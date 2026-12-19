// a fake, badly behaved customer server. no packages, just node's http module.
//   POST /hooks/:name  a webhook arrives. may be slow, fail, say 429 or be "down"
//   GET  /control      see the settings      POST /control  change them, e.g. {"outage": true}
//   GET  /received     everything that was accepted (2xx), for the tests
//   POST /reset        forget everything
import http from 'node:http';
import { createHmac } from 'node:crypto';

const settings = {
    failureRate: Number(process.env.FAILURE_RATE ?? 0.1),   // chance of a random 500
    rate429: Number(process.env.RATE_429 ?? 0.05),          // chance of 429 + Retry-After
    slowRate: Number(process.env.SLOW_RATE ?? 0.1),         // chance of a slow answer...
    maxLatencyMs: Number(process.env.MAX_LATENCY_MS ?? 10000), // ...up to this long
    outage: false,                                          // true = every request gets 503
};

let accepted = [];                     // { endpoint, eventId, key, seq, at }
let counts = { total: 0, ok: 0, failed500: 0, busy429: 0, outage503: 0, badSignature: 0 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify(body));
};

function signatureOk(name, headers, body) {
    const expected = createHmac('sha256', `whsec_${name}`).update(`${headers['webhook-timestamp']}.${body}`).digest('hex');
    return (headers['webhook-signature'] || '').split(' ').includes(`v1=${expected}`);
}

async function onWebhook(req, res, name, body) {
    counts.total++;
    if (!signatureOk(name, req.headers, body)) counts.badSignature++;

    // latency: most answers are quick, some take up to maxLatencyMs
    const slow = Math.random() < settings.slowRate;
    await sleep(slow ? Math.random() * settings.maxLatencyMs : Math.random() * 50);

    if (settings.outage) {
        counts.outage503++;
        return send(res, 503, { error: 'outage' });
    }
    const roll = Math.random();
    if (roll < settings.rate429) {
        counts.busy429++;
        return send(res, 429, { error: 'slow down' }, { 'retry-after': String(1 + Math.floor(Math.random() * 3)) });
    }
    if (roll < settings.rate429 + settings.failureRate) {
        counts.failed500++;
        return send(res, 500, { error: 'random failure' });
    }

    const event = JSON.parse(body);
    accepted.push({ endpoint: name, eventId: event.id, key: event.data?.key ?? null, seq: event.data?.seq ?? null, at: Date.now() });
    counts.ok++;
    send(res, 200, { ok: true });
}

http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', async () => {
        const url = new URL(req.url, 'http://x');
        const hook = url.pathname.match(/^\/hooks\/([\w-]+)$/);
        try {
            if (req.method === 'POST' && hook) return await onWebhook(req, res, hook[1], body);
            if (url.pathname === '/control' && req.method === 'POST') {
                Object.assign(settings, JSON.parse(body || '{}'));
                return send(res, 200, settings);
            }
            if (url.pathname === '/control') return send(res, 200, settings);
            if (url.pathname === '/received') return send(res, 200, { counts, accepted });
            if (url.pathname === '/reset' && req.method === 'POST') {
                accepted = [];
                counts = { total: 0, ok: 0, failed500: 0, busy429: 0, outage503: 0, badSignature: 0 };
                return send(res, 200, { ok: true });
            }
            send(res, 404, { error: 'not found' });
        } catch (err) {
            send(res, 400, { error: err.message });
        }
    });
}).listen(4100, () => console.log('chaos receiver on 4100', settings));
