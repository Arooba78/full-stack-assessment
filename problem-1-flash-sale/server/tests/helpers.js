import { randomUUID, createHmac } from "node:crypto";
import { pool } from "../src/db.js";
import { app } from "../src/app.js";

// empty every table and add one product with 10 units
export async function resetDb() {
    await pool.query("truncate audit_log, webhook_events, idempotency_keys, reservations, products restart identity cascade");
    await pool.query("insert into products (name, price, total, available) values ('Test Hoodie', 5000, 10, 10)");
}

export async function getStock() {
    const { rows } = await pool.query("select available, held, sold from products where id = 1");
    return rows[0];
}

export async function getState(id) {
    const { rows } = await pool.query("select state from reservations where id = $1", [id]);
    return rows[0].state;
}

// start the app on a free port, returns its url and a close function
export async function startServer() {
    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    const url = `http://localhost:${server.address().port}`;
    return { url, close: () => server.close() };
}

export function reserveAs(url, userId, body = { productId: 1, quantity: 1 }, key = randomUUID()) {
    return fetch(`${url}/api/reservations`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-user-id": userId, "idempotency-key": key },
        body: JSON.stringify(body),
    });
}

export async function createHold(url, userId) {
    const res = await reserveAs(url, userId);
    return (await res.json()).id;
}

export function checkout(url, userId, id, key = randomUUID()) {
    return fetch(`${url}/api/reservations/${id}/checkout`, {
        method: "POST",
        headers: { "x-user-id": userId, "idempotency-key": key },
    });
}

// send a webhook signed like the real provider would
export async function sendWebhook(url, event, secret = "test-secret") {
    const body = JSON.stringify({ eventId: randomUUID(), ...event });
    const signature = createHmac("sha256", secret).update(body).digest("hex");
    const res = await fetch(`${url}/api/webhooks/payments`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-signature": signature },
        body,
    });
    return { status: res.status, ...(await res.json()) };
}
