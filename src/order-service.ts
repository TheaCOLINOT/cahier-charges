import type { DatabaseState, JsonDatabase } from "./database.js";
import { ApiError } from "./errors.js";
import type { Order, Product, Status, User } from "./types.js";

const DELIVERY_DELAY_MS = 20_000;

export class OrderService {
  private readonly deliveryTimers = new Map<number, NodeJS.Timeout>();
  private onOrdersChanged: (orders: Order[]) => void = () => undefined;
  private onStockChanged: (products: Product[]) => void = () => undefined;

  constructor(private readonly database: JsonDatabase) {}

  setOrdersChangedHandler(handler: (orders: Order[]) => void): void {
    this.onOrdersChanged = handler;
  }

  setStockChangedHandler(handler: (products: Product[]) => void): void {
    this.onStockChanged = handler;
  }

  listUsers(): Promise<User[]> {
    return this.database.read((state) => state.users);
  }

  listProducts(): Promise<Product[]> {
    return this.database.read((state) => state.products);
  }

  listOrders(): Promise<Order[]> {
    return this.database.read((state) => state.orders);
  }

  async createOrder(userId: number, productId: number, quantity: number): Promise<Order> {
    const order = await this.database.update((state) => {
      const user = state.users.find((item) => item.id === userId);
      if (!user) {
        throw new ApiError("Client introuvable.", 404);
      }

      const product = state.products.find((item) => item.id === productId);
      if (!product) {
        throw new ApiError("Produit introuvable.", 404);
      }

      if (product.stock < quantity) {
        throw new ApiError("Stock insuffisant.", 409);
      }

      product.stock -= quantity;
      const created: Order = {
        id: nextOrderId(state),
        userId,
        productId,
        quantity,
        status: "preparing",
        createdAt: new Date().toISOString()
      };
      state.orders.push(created);
      return created;
    });

    await this.notifyOrdersChanged();
    await this.notifyStockChanged();
    return order;
  }

  async advanceOrder(orderId: number, targetStatus: Status): Promise<Order> {
    if (targetStatus !== "shipped" && targetStatus !== "delivered") {
      throw new ApiError("Transition de statut invalide.", 400);
    }

    const order = await this.database.update((state) => {
      const current = findOrder(state, orderId);
      const expectedStatus: Status = targetStatus === "shipped" ? "preparing" : "shipped";
      if (current.status !== expectedStatus) {
        throw new ApiError("La commande ne peut pas avancer vers ce statut.", 409);
      }

      current.status = targetStatus;
      if (targetStatus === "shipped") {
        state.shippedAt[String(orderId)] = new Date().toISOString();
      } else {
        delete state.shippedAt[String(orderId)];
      }
      return current;
    });

    if (targetStatus === "shipped") {
      this.scheduleDelivery(orderId, Date.now() + DELIVERY_DELAY_MS);
    } else {
      this.clearDeliveryTimer(orderId);
    }
    await this.notifyOrdersChanged();
    return order;
  }

  async cancelOrder(orderId: number): Promise<Order> {
    const order = await this.database.update((state) => {
      const current = findOrder(state, orderId);
      if (current.status !== "preparing") {
        throw new ApiError("Seule une commande en préparation peut être annulée.", 409);
      }

      const product = state.products.find((item) => item.id === current.productId);
      if (!product) {
        throw new ApiError("Le produit de cette commande est introuvable.", 500);
      }
      current.status = "cancelled";
      product.stock += current.quantity;
      return current;
    });

    this.clearDeliveryTimer(orderId);
    await this.notifyOrdersChanged();
    await this.notifyStockChanged();
    return order;
  }

  async resumeScheduledDeliveries(): Promise<void> {
    const pending = await this.database.read((state) =>
      state.orders
        .filter((order) => order.status === "shipped")
        .map((order) => ({
          id: order.id,
          shippedAt: state.shippedAt[String(order.id)]
        }))
    );

    for (const shipment of pending) {
      const shippedAt = Date.parse(shipment.shippedAt ?? "");
      const dueAt = Number.isNaN(shippedAt) ? Date.now() : shippedAt + DELIVERY_DELAY_MS;
      this.scheduleDelivery(shipment.id, dueAt);
    }
  }

  private scheduleDelivery(orderId: number, dueAt: number): void {
    this.clearDeliveryTimer(orderId);
    const timer = setTimeout(() => {
      void this.deliverAutomatically(orderId).catch((error: unknown) => {
        console.error(`Échec de la livraison automatique de la commande ${orderId}:`, error);
        this.scheduleDelivery(orderId, Date.now() + 1_000);
      });
    }, Math.max(0, dueAt - Date.now()));
    this.deliveryTimers.set(orderId, timer);
  }

  private async deliverAutomatically(orderId: number): Promise<void> {
    const changed = await this.database.update((state) => {
      const order = state.orders.find((item) => item.id === orderId);
      if (!order || order.status !== "shipped") {
        return false;
      }

      order.status = "delivered";
      delete state.shippedAt[String(orderId)];
      return true;
    });

    this.clearDeliveryTimer(orderId);
    if (changed) {
      await this.notifyOrdersChanged();
    }
  }

  private clearDeliveryTimer(orderId: number): void {
    const timer = this.deliveryTimers.get(orderId);
    if (timer) {
      clearTimeout(timer);
      this.deliveryTimers.delete(orderId);
    }
  }

  private async notifyOrdersChanged(): Promise<void> {
    this.onOrdersChanged(await this.listOrders());
  }

  private async notifyStockChanged(): Promise<void> {
    this.onStockChanged(await this.listProducts());
  }
}

function findOrder(state: DatabaseState, orderId: number): Order {
  const order = state.orders.find((item) => item.id === orderId);
  if (!order) {
    throw new ApiError("Commande introuvable.", 404);
  }
  return order;
}

function nextOrderId(state: DatabaseState): number {
  return state.orders.reduce((largest, order) => Math.max(largest, order.id), 0) + 1;
}
