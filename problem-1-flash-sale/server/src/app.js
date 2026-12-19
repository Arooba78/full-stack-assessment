import express from "express";
import fs from "fs";
import {pool} from "./db.js";
import {reserve} from "./reserve.js";
import {idempotent} from "./idempotent.js";
import {tx} from "./db.js";
import {transition, startExpiryJob} from "./states.js";
import {startPayment, requestPayment, validSignature, handlePaymentEvent} from "./payments.js";
import {startListener, onChange, openStream} from "./live.js";
import {fileURLToPath} from "node:url";

// exported so the tests can start it on a random port
export const app = express();
// keep the raw bytes too: the webhook signature is checked on them
app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));

app.get ("/api/products/:id", async (req, res) => {
    const {rows} = await pool.query ("select * from products where id = $1", [req.params.id]);
    if (rows.length === 0) {
        return res.status(404).json({error: "Not found"});
    }
    res.json(rows[0]);
});

// live stock: send the numbers now, then again every time they change
app.get("/api/products/:id/stream", async (req, res) => {
    const {rows} = await pool.query("select id, available, held, sold from products where id = $1", [req.params.id]);
    if (rows.length === 0) {
        return res.status(404).json({error: "Not found"});
    }
    const unsubscribe = onChange("stock", (stock) => {
        if (String(stock.id) === req.params.id) send("stock", stock);
    });
    const send = openStream(req, res, unsubscribe);
    send("stock", rows[0]);
});

app.post ("/api/reservations", async (req, res) => {
    const userId = req.get("X-user-id");
    if (!userId) {
        return res.status(400).json({error: "Missing user id"});
    }
    const {productId, quantity} = req.body;
    if (!Number.isInteger(quantity) || quantity < 1) {
        return res.status(400).json({error: "Quantity must be 1 or more"});
    }
    const key = req.get("idempotency-key");
    const result = await idempotent(userId, "reserve", key, req.body, async (client) => {
        const reservation = await reserve(client, userId, productId, quantity);
        return { status: 201, body: reservation };
    });
    res.status(result.status).json(result.body);
});

app.get("/api/reservations", async (req, res) => {
    const userId = req.get("X-user-id");
    const {rows} = await pool.query("select * from reservations where user_id = $1 order by created_at desc", [userId]);
    res.json(rows);
});

// cancel my hold, the units go back into stock
app.post("/api/reservations/:id/cancel", async (req, res) => {
    const userId = req.get("X-user-id");
    const reservation = await tx(async (client) => {
        const {rows} = await client.query("select user_id from reservations where id = $1", [req.params.id]);
        if (rows.length === 0 || rows[0].user_id !== userId) {
            return null;
        }
        return transition(client, req.params.id, "RELEASED", "cancelled by user");
    });
    if (!reservation) {
        return res.status(404).json({error: "Not found"});
    }
    res.json(reservation);
});

// pay for my hold. 202 = accepted, the result comes later by webhook
app.post("/api/reservations/:id/checkout", async (req, res) => {
    const userId = req.get("X-user-id");
    const key = req.get("idempotency-key");
    const result = await idempotent(userId, "checkout", key, { id: req.params.id }, async (client) => {
        const payment = await startPayment(client, userId, req.params.id);
        return { status: 202, body: payment };
    });
    // only charge for a new checkout, never for a replayed one
    if (!result.replayed) {
        requestPayment(result.body);
    }
    res.status(result.status).json(result.body);
});

// the payment provider calls this when a charge succeeds or fails
app.post("/api/webhooks/payments", async (req, res) => {
    if (!validSignature(req.rawBody, req.get("x-signature"))) {
        return res.status(401).json({error: "bad signature"});
    }
    const outcome = await handlePaymentEvent(req.body);
    res.json({ outcome });
});

// admin: stock, how many reservations are in each state, the latest 50
app.get("/api/admin/overview", async (req, res) => {
    const products = await pool.query("select * from products order by id");
    const counts = await pool.query("select state, count(*)::int as count from reservations group by state order by state");
    const recent = await pool.query("select * from reservations order by created_at desc limit 50");
    res.json({ products: products.rows, counts: counts.rows, reservations: recent.rows });
});

// admin: the full history of one reservation
app.get("/api/admin/reservations/:id/audit", async (req, res) => {
    const {rows} = await pool.query("select * from audit_log where reservation_id = $1 order by id", [req.params.id]);
    res.json(rows);
});

// admin live: says "changed" whenever stock or any reservation changes, the page then reloads the overview
app.get("/api/admin/stream", (req, res) => {
    const offStock = onChange("stock", () => send("changed", {}));
    const offReservations = onChange("reservations", (r) => send("changed", r));
    const send = openStream(req, res, () => { offStock(); offReservations(); });
    send("changed", {});
});

app.use((err, req, res, next) => {
  // e.g. /api/products/abc: "abc" is not a valid id
  if (err.code === "22P02") {
    return res.status(404).json({ error: "Not found" });
  }
  if (err.status) {
    return res.status(err.status).json({ error: err.message });
  }
  console.error(err);
  res.status(500).json({ error: "something went wrong" });
});

// make the tables (safe to run every start)
export async function migrate() {
    const schema = fs.readFileSync(new URL("../sql/schema.sql", import.meta.url), "utf8");
    await pool.query(schema);
}

// only when run as `node src/app.js`, not when a test imports this file
if (process.argv[1] === fileURLToPath(import.meta.url)) {
    await migrate();
    await startListener();
    startExpiryJob();
    app.listen(3001, () => console.log("server on 3001"));
}