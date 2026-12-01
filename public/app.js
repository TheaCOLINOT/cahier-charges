const form = document.querySelector("#order-form");
const userSelect = document.querySelector("#user");
const productSelect = document.querySelector("#product");
const quantityInput = document.querySelector("#quantity");
const message = document.querySelector("#message");
const productsList = document.querySelector("#products");
const ordersList = document.querySelector("#orders");
const connection = document.querySelector("#connection");

const statusLabels = {
  preparing: "En préparation",
  shipped: "Expédiée",
  delivered: "Livrée",
  cancelled: "Annulée"
};

let users = [];
let products = [];

async function loadInitialData() {
  const [usersResponse, productsResponse, ordersResponse] = await Promise.all([
    fetch("/api/users"),
    fetch("/api/products"),
    fetch("/api/orders")
  ]);
  if (!usersResponse.ok || !productsResponse.ok || !ordersResponse.ok) {
    throw new Error("Impossible de charger les données de la boutique.");
  }

  users = await usersResponse.json();
  products = await productsResponse.json();
  fillUsers();
  renderProducts();
  renderOrders(await ordersResponse.json());
}

function fillUsers() {
  userSelect.replaceChildren(...users.map((user) => {
    const option = document.createElement("option");
    option.value = user.id;
    option.textContent = user.name;
    return option;
  }));
}

function renderProducts() {
  productSelect.replaceChildren(...products.map((product) => {
    const option = document.createElement("option");
    option.value = product.id;
    option.textContent = `${product.name} (${product.stock} en stock)`;
    option.disabled = product.stock === 0;
    return option;
  }));

  productsList.replaceChildren(...products.map((product) => {
    const item = document.createElement("li");
    item.textContent = `${product.name} — ${product.stock} disponible(s)`;
    return item;
  }));
}

function renderOrders(orders) {
  if (orders.length === 0) {
    ordersList.textContent = "Aucune commande pour le moment.";
    return;
  }

  ordersList.replaceChildren(...[...orders].reverse().map((order) => {
    const card = document.createElement("article");
    card.className = "order";

    const title = document.createElement("h3");
    title.textContent = `Commande #${order.id}`;

    const customer = users.find((user) => user.id === order.userId);
    const product = products.find((item) => item.id === order.productId);
    const details = document.createElement("p");
    details.textContent = `${customer?.name ?? "Client"} · ${product?.name ?? "Produit"} · quantité ${order.quantity}`;

    const status = document.createElement("span");
    status.className = `status status-${order.status}`;
    status.textContent = statusLabels[order.status] ?? order.status;

    const date = document.createElement("time");
    date.dateTime = order.createdAt;
    date.textContent = new Date(order.createdAt).toLocaleString("fr-FR");

    const actions = document.createElement("div");
    actions.className = "actions";
    if (order.status === "preparing") {
      actions.append(
        createActionButton("Marquer expédiée", () => updateStatus(order.id, "shipped")),
        createActionButton("Annuler", () => cancelOrder(order.id))
      );
    } else if (order.status === "shipped") {
      actions.append(createActionButton("Marquer livrée", () => updateStatus(order.id, "delivered")));
    }

    card.append(title, details, status, date, actions);
    return card;
  }));
}

function createActionButton(label, action) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.addEventListener("click", action);
  return button;
}

async function refreshData() {
  await Promise.all([refreshProducts(), refreshOrders()]);
}

async function refreshProducts() {
  const response = await fetch("/api/products");
  if (!response.ok) {
    throw new Error("Impossible d'actualiser le stock.");
  }
  products = await response.json();
  renderProducts();
}

async function refreshOrders() {
  const response = await fetch("/api/orders");
  if (!response.ok) {
    throw new Error("Impossible d'actualiser les commandes.");
  }
  renderOrders(await response.json());
}

async function updateStatus(orderId, status) {
  await sendOrderAction(`/api/orders/${orderId}/status`, "PATCH", { status });
}

async function cancelOrder(orderId) {
  await sendOrderAction(`/api/orders/${orderId}/cancel`, "POST");
}

async function sendOrderAction(url, method, body) {
  const response = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined
  });
  const result = await response.json();
  if (!response.ok) {
    message.textContent = result.error ?? "Une erreur est survenue.";
    return;
  }
  message.textContent = "Commande mise à jour.";
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  message.textContent = "";
  const response = await fetch("/api/orders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      userId: Number(userSelect.value),
      productId: Number(productSelect.value),
      quantity: Number(quantityInput.value)
    })
  });
  const result = await response.json();
  if (!response.ok) {
    message.textContent = result.error ?? "La commande n'a pas pu être créée.";
    return;
  }
  message.textContent = `Commande #${result.id} créée.`;
  quantityInput.value = "1";
  await refreshData();
});

const events = new EventSource("/api/events");
events.addEventListener("open", () => {
  connection.textContent = "En direct";
  connection.classList.add("connected");
});
events.addEventListener("error", () => {
  connection.textContent = "Reconnexion…";
  connection.classList.remove("connected");
});
events.addEventListener("orders", () => {
  void refreshOrders().catch((error) => {
    message.textContent = error.message;
  });
});
events.addEventListener("stock", () => {
  void refreshProducts().catch((error) => {
    message.textContent = error.message;
  });
});

loadInitialData().catch((error) => {
  message.textContent = error.message;
});
