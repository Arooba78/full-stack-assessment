import { describe, it, expect, beforeEach, beforeAll, afterAll } from "vitest";
import { resetDb, getStock, startServer, reserveAs } from "./helpers.js";
import { pool } from "../src/db.js";

let server;
beforeAll(async () => { server = await startServer(); });
afterAll(() => server.close());
beforeEach(resetDb);

describe("no overselling", () => {
    it("200 people at once for 10 units: exactly 10 get one", async () => {
        const results = await Promise.all(
            Array.from({ length: 200 }, (_, i) => reserveAs(server.url, `user${i}`))
        );
        const ok = results.filter((r) => r.status === 201).length;
        const soldOut = results.filter((r) => r.status === 409).length;
        expect(ok).toBe(10);
        expect(soldOut).toBe(190);
        expect(await getStock()).toEqual({ available: 0, held: 10, sold: 0 });
    });
});

describe("max 2 per person", () => {
    it("one user clicking 10 times at once gets exactly 2", async () => {
        const results = await Promise.all(
            Array.from({ length: 10 }, () => reserveAs(server.url, "ali"))
        );
        expect(results.filter((r) => r.status === 201).length).toBe(2);
        expect(await getStock()).toEqual({ available: 8, held: 2, sold: 0 });
    });

    it("asking for 3 at once is refused and nothing is held", async () => {
        const res = await reserveAs(server.url, "sara", { productId: 1, quantity: 3 });
        expect(res.status).toBe(409);
        expect(await getStock()).toEqual({ available: 10, held: 0, sold: 0 });
    });

    it("bad input gets a 400, not a crash", async () => {
        const res = await reserveAs(server.url, "sara", { productId: 1, quantity: "abc" });
        expect(res.status).toBe(400);
    });
});

describe("idempotency", () => {
    it("the same key sent 5 times at once makes one reservation", async () => {
        const results = await Promise.all(
            Array.from({ length: 5 }, () => reserveAs(server.url, "ali", undefined, "click-1"))
        );
        const bodies = await Promise.all(results.map((r) => r.json()));
        expect(new Set(bodies.map((b) => b.id)).size).toBe(1);
        const { rows } = await pool.query("select count(*)::int as n from reservations");
        expect(rows[0].n).toBe(1);
    });

    it("the same key with a different body is rejected", async () => {
        await reserveAs(server.url, "ali", { productId: 1, quantity: 1 }, "click-2");
        const res = await reserveAs(server.url, "ali", { productId: 1, quantity: 2 }, "click-2");
        expect(res.status).toBe(422);
    });

    it("a failed request does not use up its key", async () => {
        await reserveAs(server.url, "ali", { productId: 1, quantity: 2 });
        const first = await reserveAs(server.url, "ali", { productId: 1, quantity: 1 }, "click-3");
        expect(first.status).toBe(409);
        await pool.query("update reservations set state = 'RELEASED' where user_id = 'ali'");
        await pool.query("update products set available = 10, held = 0");
        const retry = await reserveAs(server.url, "ali", { productId: 1, quantity: 1 }, "click-3");
        expect(retry.status).toBe(201);
    });

    it("no key is a 400", async () => {
        const res = await fetch(`${server.url}/api/reservations`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-user-id": "ali" },
            body: JSON.stringify({ productId: 1, quantity: 1 }),
        });
        expect(res.status).toBe(400);
    });
});
