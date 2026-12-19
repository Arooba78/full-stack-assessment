import { it, expect, beforeEach, beforeAll, afterAll } from "vitest";
import { resetDb, startServer, reserveAs } from "./helpers.js";
import { startListener } from "../src/live.js";

let server;
let listener;
beforeAll(async () => {
    server = await startServer();
    listener = await startListener();
});
afterAll(async () => {
    server.close();
    await listener.end();
});
beforeEach(resetDb);

it("the stock stream pushes the new numbers after a reservation", async () => {
    const res = await fetch(`${server.url}/api/products/1/stream`);
    const reader = res.body.getReader();
    const seen = [];

    // read events until we see the stock drop to 9
    const done = (async () => {
        let text = "";
        while (!seen.some((s) => s.available === 9)) {
            const { value } = await reader.read();
            text += new TextDecoder().decode(value);
            for (const match of text.matchAll(/event: stock\ndata: (.*)\n\n/g)) seen.push(JSON.parse(match[1]));
            text = text.slice(text.lastIndexOf("\n\n") + 2);
        }
    })();

    await reserveAs(server.url, "ali");
    await done;
    reader.cancel();
    expect(seen[0].available).toBe(10);
    expect(seen.at(-1)).toMatchObject({ available: 9, held: 1 });
});
