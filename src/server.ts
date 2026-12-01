import express from "express";
import type { ErrorRequestHandler, Request, RequestHandler, Response } from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JsonDatabase } from "./database.js";
import { ApiError } from "./errors.js";
import { OrderService } from "./order-service.js";
import type { Order, Product } from "./types.js";

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const database = await JsonDatabase.open();
const orders = new OrderService(database);
const eventClients = new Set<Response>();

app.use(express.json({ limit: "10kb" }));
app.use(express.static(path.resolve(currentDirectory, "../public")));

const requireJsonBody: RequestHandler = (request, _response, next) => {
  if (!request.is("application/json")) {
    next(new ApiError("Le corps de la requête doit être au format JSON.", 415));
    return;
  }
  next();
};

app.get("/api/users", async (_request, response) => {
  response.json(await orders.listUsers());
});

app.get("/api/products", async (_request, response) => {
  response.json(await orders.listProducts());
});

app.get("/api/orders", async (_request, response) => {
  response.json(await orders.listOrders());
});

app.post("/api/orders", requireJsonBody, async (request, response) => {
  const body: unknown = request.body;
  if (!isRecord(body)) {
    throw new ApiError("Le corps de la requête doit être un objet JSON.", 400);
  }
  const userId = body?.userId;
  const productId = body?.productId;
  const quantity = body?.quantity;

  if (
    !isPositiveInteger(userId) ||
    !isPositiveInteger(productId) ||
    !isPositiveInteger(quantity)
  ) {
    throw new ApiError("userId, productId et quantity doivent être des entiers positifs.", 400);
  }

  response.status(201).json(await orders.createOrder(userId, productId, quantity));
});

app.patch("/api/orders/:orderId/status", requireJsonBody, async (request, response) => {
  const orderId = parseOrderId(request);
  const body: unknown = request.body;
  if (!isRecord(body)) {
    throw new ApiError("Le corps de la requête doit être un objet JSON.", 400);
  }
  const status = body?.status;
  if (status !== "shipped" && status !== "delivered") {
    throw new ApiError("Le statut doit être shipped ou delivered.", 400);
  }

  response.json(await orders.advanceOrder(orderId, status));
});

app.post("/api/orders/:orderId/cancel", async (request, response) => {
  response.json(await orders.cancelOrder(parseOrderId(request)));
});

app.get("/api/events", async (_request, response) => {
  response.status(200).set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no"
  });
  response.flushHeaders();
  response.write("retry: 3000\n\n");

  eventClients.add(response);
  const [currentOrders, currentProducts] = await Promise.all([
    orders.listOrders(),
    orders.listProducts()
  ]);
  writeOrdersEvent(response, currentOrders);
  writeStockEvent(response, currentProducts);

  const heartbeat = setInterval(() => {
    response.write(": keep-alive\n\n");
  }, 15_000);

  response.on("close", () => {
    clearInterval(heartbeat);
    eventClients.delete(response);
  });
});

app.use("/api", (_request, response) => {
  response.status(404).json({ error: "Route API introuvable." });
});

orders.setOrdersChangedHandler((currentOrders) => {
  for (const client of eventClients) {
    writeOrdersEvent(client, currentOrders);
  }
});

orders.setStockChangedHandler((currentProducts) => {
  for (const client of eventClients) {
    writeStockEvent(client, currentProducts);
  }
});

const errorHandler: ErrorRequestHandler = (
  error: unknown,
  _request: Request,
  response: Response,
  next
) => {
  if (error instanceof ApiError) {
    response.status(error.statusCode).json({ error: error.message });
    return;
  }

  if (isRecord(error) && error.type === "entity.parse.failed") {
    response.status(400).json({ error: "Le corps de la requête doit être un JSON valide." });
    return;
  }

  if (isRecord(error) && error.type === "entity.too.large") {
    response.status(413).json({ error: "Le corps de la requête est trop volumineux." });
    return;
  }

  if (
    isRecord(error) &&
    (error.type === "encoding.unsupported" ||
      error.type === "entity.unsupported" ||
      error.type === "charset.unsupported")
  ) {
    response.status(415).json({ error: "Le format ou l'encodage de la requête n'est pas pris en charge." });
    return;
  }

  console.error("Erreur non gérée par l'API:", error);
  if (response.headersSent) {
    next(error);
    return;
  }
  response.status(500).json({ error: "Erreur interne du serveur." });
};
app.use(errorHandler);

const port = Number(process.env.PORT ?? 3000);
await orders.resumeScheduledDeliveries();
app.listen(port, "0.0.0.0", () => {
  console.log(`Serveur disponible sur http://localhost:${port}`);
});

function parseOrderId(request: Request): number {
  const orderId = Number(request.params.orderId);
  if (!Number.isSafeInteger(orderId) || orderId <= 0) {
    throw new ApiError("Identifiant de commande invalide.", 400);
  }
  return orderId;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function writeOrdersEvent(response: Response, currentOrders: Order[]): void {
  response.write(`event: orders\ndata: ${JSON.stringify(currentOrders)}\n\n`);
}

function writeStockEvent(response: Response, currentProducts: Product[]): void {
  response.write(`event: stock\ndata: ${JSON.stringify(currentProducts)}\n\n`);
}
