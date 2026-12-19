// fires many reservations at once and checks nothing was oversold
// usage: node load-test/run.mjs [requests] [productId]
import { randomUUID } from "node:crypto";

const BASE = process.env.BASE_URL || "http://localhost:3001";
const REQUESTS = Number(process.argv[2] || 2000);
const PRODUCT = Number(process.argv[3] || 1);

const stock = async () => (await fetch(`${BASE}/api/products/${PRODUCT}`)).json();

const before = await stock();
console.log(`before: available ${before.available}, held ${before.held}, sold ${before.sold}`);
console.log(`firing ${REQUESTS} reservations at the same time...`);

const started = Date.now();
const statuses = await Promise.all(
    Array.from({ length: REQUESTS }, (_, i) =>
        fetch(`${BASE}/api/reservations`, {
            method: "POST",
            headers: {
                "content-type": "application/json",
                "x-user-id": `load-${i}-${randomUUID()}`, // a different user each, so only stock limits them
                "idempotency-key": randomUUID(),
            },
            body: JSON.stringify({ productId: PRODUCT, quantity: 1 }),
        }).then((r) => r.status).catch(() => "network error")
    )
);
const ms = Date.now() - started;

const counts = {};
for (const s of statuses) counts[s] = (counts[s] || 0) + 1;
const after = await stock();

console.log(`done in ${ms} ms`);
console.log("responses:", counts);
console.log(`after: available ${after.available}, held ${after.held}, sold ${after.sold}`);

const expected = Math.min(REQUESTS, before.available);
const ok = (counts[201] || 0) === expected
    && after.held - before.held === expected
    && after.available + after.held + after.sold === after.total;
console.log(ok
    ? `PASS: exactly ${expected} reserved, never more than the stock`
    : `FAIL: expected ${expected} reservations`);
process.exit(ok ? 0 : 1);
