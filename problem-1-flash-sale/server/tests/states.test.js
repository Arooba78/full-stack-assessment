import { describe, it, expect, beforeEach, beforeAll, afterAll } from "vitest";
import { resetDb, getStock, getState, startServer, createHold } from "./helpers.js";
import { pool, tx } from "../src/db.js";
import { expireHolds, transition, canTransition } from "../src/states.js";

let server;
beforeAll(async () => { server = await startServer(); });
afterAll(() => server.close());
beforeEach(resetDb);

describe("expiry", () => {
    it("a hold that ran out returns its units", async () => {
        const id = await createHold(server.url, "ali");
        await pool.query("update reservations set expires_at = now() - interval '1 second' where id = $1", [id]);
        await expireHolds();
        expect(await getState(id)).toBe("EXPIRED");
        expect(await getStock()).toEqual({ available: 10, held: 0, sold: 0 });
    });

    it("holds that expired while the server was down are released on the first tick after restart", async () => {
        // the server is down for 30 minutes: no timer runs, the holds just sit there
        const a = await createHold(server.url, "ali");
        const b = await createHold(server.url, "sara");
        const c = await createHold(server.url, "zoe");
        await pool.query("update reservations set expires_at = now() - interval '30 minutes' where id in ($1, $2)", [a, b]);
        expect(await getState(a)).toBe("HELD");

        // restart: the expiry job's first tick reads expires_at from the database
        await expireHolds();
        expect(await getState(a)).toBe("EXPIRED");
        expect(await getState(b)).toBe("EXPIRED");
        expect(await getState(c)).toBe("HELD");
        expect(await getStock()).toEqual({ available: 9, held: 1, sold: 0 });
    });

    it("a hold that still has time is left alone", async () => {
        const id = await createHold(server.url, "ali");
        await expireHolds();
        expect(await getState(id)).toBe("HELD");
    });
});

describe("state machine", () => {
    it("rejects moves that are not allowed", async () => {
        expect(canTransition("HELD", "CONFIRMED")).toBe(false);
        expect(canTransition("RELEASED", "HELD")).toBe(false);
        const id = await createHold(server.url, "ali");
        await expect(tx((client) => transition(client, id, "CONFIRMED", "test"))).rejects.toThrow("can't go from HELD to CONFIRMED");
    });

    it("cancel returns the units and writes the audit log", async () => {
        const id = await createHold(server.url, "ali");
        const res = await fetch(`${server.url}/api/reservations/${id}/cancel`, { method: "POST", headers: { "x-user-id": "ali" } });
        expect(res.status).toBe(200);
        expect(await getStock()).toEqual({ available: 10, held: 0, sold: 0 });
        const { rows } = await pool.query("select from_state, to_state from audit_log where reservation_id = $1 order by id", [id]);
        expect(rows).toEqual([
            { from_state: null, to_state: "HELD" },
            { from_state: "HELD", to_state: "RELEASED" },
        ]);
    });

    it("someone else can't cancel my hold", async () => {
        const id = await createHold(server.url, "ali");
        const res = await fetch(`${server.url}/api/reservations/${id}/cancel`, { method: "POST", headers: { "x-user-id": "sara" } });
        expect(res.status).toBe(404);
    });

    it("the audit log can't be edited or deleted", async () => {
        await createHold(server.url, "ali");
        await expect(pool.query("update audit_log set reason = 'x'")).rejects.toThrow("append only");
        await expect(pool.query("delete from audit_log")).rejects.toThrow("append only");
    });
});
