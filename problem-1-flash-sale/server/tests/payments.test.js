import { describe, it, expect, beforeEach, beforeAll, afterAll } from "vitest";
import { resetDb, getStock, getState, startServer, createHold, checkout, sendWebhook } from "./helpers.js";
import { pool } from "../src/db.js";
import { expireHolds } from "../src/states.js";

let server;
beforeAll(async () => { server = await startServer(); });
afterAll(() => server.close());
beforeEach(resetDb);

// a reservation in PAYMENT_PENDING, attempt 1
async function pendingHold(user = "ali") {
    const id = await createHold(server.url, user);
    const res = await checkout(server.url, user, id);
    expect(res.status).toBe(202);
    return id;
}

describe("checkout", () => {
    it("moves the hold to PAYMENT_PENDING", async () => {
        const id = await pendingHold();
        expect(await getState(id)).toBe("PAYMENT_PENDING");
    });

    it("the same checkout key twice is one payment attempt", async () => {
        const id = await createHold(server.url, "ali");
        await checkout(server.url, "ali", id, "pay-1");
        const again = await checkout(server.url, "ali", id, "pay-1");
        expect((await again.json()).payment_attempt).toBe(1);
    });

    it("an expired hold can't be paid", async () => {
        const id = await createHold(server.url, "ali");
        await pool.query("update reservations set expires_at = now() - interval '1 second' where id = $1", [id]);
        const res = await checkout(server.url, "ali", id);
        expect(res.status).toBe(409);
    });
});

describe("webhooks", () => {
    it("success confirms and the units become sold", async () => {
        const id = await pendingHold();
        const r = await sendWebhook(server.url, { reservationId: id, attempt: 1, status: "succeeded" });
        expect(r.outcome).toBe("confirmed");
        expect(await getStock()).toEqual({ available: 9, held: 0, sold: 1 });
    });

    it("failure returns the units", async () => {
        const id = await pendingHold();
        await sendWebhook(server.url, { reservationId: id, attempt: 1, status: "failed" });
        expect(await getState(id)).toBe("FAILED");
        expect(await getStock()).toEqual({ available: 10, held: 0, sold: 0 });
    });

    it("a wrong signature is rejected", async () => {
        const id = await pendingHold();
        const r = await sendWebhook(server.url, { reservationId: id, attempt: 1, status: "succeeded" }, "wrong-secret");
        expect(r.status).toBe(401);
        expect(await getState(id)).toBe("PAYMENT_PENDING");
    });

    it("a duplicate webhook is handled once", async () => {
        const id = await pendingHold();
        const event = { eventId: "evt-1", reservationId: id, attempt: 1, status: "succeeded" };
        expect((await sendWebhook(server.url, event)).outcome).toBe("confirmed");
        expect((await sendWebhook(server.url, event)).outcome).toBe("duplicate");
        expect(await getStock()).toEqual({ available: 9, held: 0, sold: 1 });
    });

    it("'failed' arriving after 'succeeded' does not undo the sale", async () => {
        const id = await pendingHold();
        await sendWebhook(server.url, { reservationId: id, attempt: 1, status: "succeeded" });
        const late = await sendWebhook(server.url, { reservationId: id, attempt: 1, status: "failed" });
        expect(late.outcome).toBe("ignored");
        expect(await getState(id)).toBe("CONFIRMED");
        expect(await getStock()).toEqual({ available: 9, held: 0, sold: 1 });
    });

    it("an old attempt failing while a retry runs is ignored", async () => {
        const id = await pendingHold();
        await checkout(server.url, "ali", id); // attempt 2
        const old = await sendWebhook(server.url, { reservationId: id, attempt: 1, status: "failed" });
        expect(old.outcome).toBe("stale");
        expect(await getState(id)).toBe("PAYMENT_PENDING");
    });

    it("an old attempt succeeding after a retry still confirms, a second success is flagged for refund", async () => {
        const id = await pendingHold();
        await checkout(server.url, "ali", id); // attempt 2
        expect((await sendWebhook(server.url, { reservationId: id, attempt: 1, status: "succeeded" })).outcome).toBe("confirmed");
        expect((await sendWebhook(server.url, { reservationId: id, attempt: 2, status: "succeeded" })).outcome).toBe("extra charge");
        expect(await getStock()).toEqual({ available: 9, held: 0, sold: 1 });
    });

    it("payment succeeding after the hold expired (units already given away) is refunded", async () => {
        const id = await pendingHold();
        await pool.query("update reservations set expires_at = now() - interval '1 second' where id = $1", [id]);
        await expireHolds();
        // someone else takes the released unit
        await createHold(server.url, "sara");
        const late = await sendWebhook(server.url, { reservationId: id, attempt: 1, status: "succeeded" });
        expect(late.outcome).toBe("refunded");
        expect(await getState(id)).toBe("REFUNDED");
        expect(await getStock()).toEqual({ available: 9, held: 1, sold: 0 });
    });
});
