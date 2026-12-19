// a fake payment provider that misbehaves on purpose
import http from "node:http";
import { createHmac, randomUUID } from "node:crypto";

const WEBHOOK_URL = process.env.WEBHOOK_URL || 'http://localhost:3001/api/webhooks/payments';
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || 'dev-secret';

// failure rates, change them with env vars
const DECLINE_RATE = Number(process.env.DECLINE_RATE ?? 0.2);         // card declined
const TIMEOUT_RATE = Number(process.env.TIMEOUT_RATE ?? 0.1);         // no answer for 30s
const DUPLICATE_RATE = Number(process.env.DUPLICATE_RATE ?? 0.05);    // same webhook sent twice
const OUT_OF_ORDER_RATE = Number(process.env.OUT_OF_ORDER_RATE ?? 0.05); // a late "failed" after "succeeded"

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// each (reservation, attempt) is charged only once, even if /pay is called again
const charged = new Set();

async function sendWebhook(event) {
    const body = JSON.stringify(event);
    const signature = createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex');
    try {
        await fetch(WEBHOOK_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-signature': signature },
            body,
        });
    } catch (err) {
        console.error('webhook failed', err.message);
    }
}

async function charge(reservationId, attempt) {
    await sleep(500 + Math.random() * 1500);
    const status = Math.random() < DECLINE_RATE ? 'failed' : 'succeeded';
    const event = { eventId: randomUUID(), reservationId, attempt, status };
    console.log(`charge ${reservationId} attempt ${attempt}: ${status}`);
    await sendWebhook(event);

    if (Math.random() < DUPLICATE_RATE) {
        console.log('  sending it twice');
        await sendWebhook(event);
    }
    if (status === 'succeeded' && Math.random() < OUT_OF_ORDER_RATE) {
        console.log('  sending a late "failed" too');
        await sleep(500);
        await sendWebhook({ ...event, eventId: randomUUID(), status: 'failed' });
    }
}

http.createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/pay') {
        res.writeHead(404).end();
        return;
    }
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const { reservationId, attempt } = JSON.parse(raw);

    // sometimes hang for 30s before answering, like a slow provider
    if (Math.random() < TIMEOUT_RATE) {
        console.log(`pay ${reservationId} attempt ${attempt}: hanging 30s`);
        await sleep(30000);
    }
    res.writeHead(202, { 'content-type': 'application/json' }).end('{"accepted":true}');

    const id = `${reservationId}:${attempt}`;
    if (!charged.has(id)) {
        charged.add(id);
        charge(reservationId, attempt);
    }
}).listen(4000, () => console.log('payment mock on 4000'));
