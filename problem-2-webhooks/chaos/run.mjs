// the chaos test from the brief. run it with the stack up:
//   docker compose up -d --build --scale worker=3
//   node chaos/run.mjs            (or: node chaos/run.mjs 20000)
//
// 1. publishes 20,000 events over 3 tenants (noisy floods 90%, two quiet ones trickle), with ordering keys
// 2. meanwhile kills a random worker with kill -9 every few seconds and starts it again
// 3. waits until everything is delivered, then checks:
//    - zero lost: every accepted event reached the receiver
//    - order: per endpoint + ordering key, events arrived in publish order
//    - fairness: the quiet tenants' events were not stuck behind the noisy one
import { execSync } from 'node:child_process';

const API = process.env.API_URL || 'http://localhost:3002';
const RECEIVER = process.env.RECEIVER_URL || 'http://localhost:4100';
const TOTAL = Number(process.argv[2] || 20000);

// noisy floods as fast as it can (90%). the quiet tenants send a trickle (5% each):
// a few events per key, with a random pause of up to 20s before each one,
// so they keep arriving while the noisy backlog is at its biggest
const quiet = Math.round(TOTAL * 0.05);
const plan = [
    { tenant: 'megastore', key: 'key_megastore', count: TOTAL - 2 * quiet, keys: 400, pauseMs: 0 },
    { tenant: 'bookshop', key: 'key_bookshop', count: quiet, keys: 200, pauseMs: 20000 },
    { tenant: 'cafe', key: 'key_cafe', count: quiet, keys: 200, pauseMs: 20000 },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sh = (cmd) => execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
const published = new Map(); // eventId -> { tenant, key, seq, at }

async function post(url, body, apiKey) {
    const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(apiKey && { 'x-api-key': apiKey }) },
        body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
}

// one ordering key = one chain of events published one after another (that's what "order" means).
// all chains run at the same time
async function publishChain(t, keyName, seqs) {
    for (const seq of seqs) {
        if (t.pauseMs) await sleep(Math.random() * t.pauseMs);
        const payload = { key: keyName, seq };
        for (let tries = 0; ; tries++) {
            try {
                const res = await post(`${API}/api/events`, { type: 'order.updated', orderingKey: keyName, payload }, t.key);
                if (res.status === 202) {
                    published.set(res.body.id, { tenant: t.tenant, key: keyName, seq, at: Date.now() });
                    break;
                }
            } catch {}
            if (tries > 5) throw new Error(`could not publish ${keyName} ${seq}`);
            await sleep(200);
        }
    }
}

async function publishAll() {
    const chains = [];
    for (const t of plan) {
        const perKey = Math.ceil(t.count / t.keys);
        for (let k = 0; k < t.keys; k++) {
            const seqs = [];
            for (let s = 1; s <= perKey && k * perKey + s <= t.count; s++) seqs.push(s);
            chains.push(publishChain(t, `${t.tenant}-k${k}`, seqs));
        }
    }
    await Promise.all(chains);
}

// kill -9 a random worker, start it again 2s later, repeat
async function chaosMonkey(stop) {
    let kills = 0;
    while (!stop.done) {
        await sleep(8000);
        if (stop.done) break;
        const workers = sh('docker ps --filter name=webhooks-worker --format {{.ID}}').split('\n').filter(Boolean);
        if (workers.length === 0) continue;
        const victim = workers[Math.floor(Math.random() * workers.length)];
        sh(`docker kill -s KILL ${victim}`);
        kills++;
        console.log(`  kill -9 worker ${victim} (#${kills})`);
        await sleep(2000);
        sh(`docker start ${victim}`);
    }
    return kills;
}

const pct = (list, p) => {
    const sorted = [...list].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? 0;
};

// ------------------------------------------------------------------
await post(`${RECEIVER}/reset`, {});
console.log(`publishing ${TOTAL} events: ${plan.map((t) => `${t.tenant} ${t.count}`).join(', ')}`);

const stop = { done: false };
const monkey = chaosMonkey(stop);
const started = Date.now();
await publishAll();
console.log(`published ${published.size} in ${((Date.now() - started) / 1000).toFixed(1)}s, waiting for delivery...`);

// wait until the receiver has accepted every event (or give up after 10 minutes)
let received;
const deadline = Date.now() + 10 * 60 * 1000;
while (Date.now() < deadline) {
    received = await (await fetch(`${RECEIVER}/received`)).json();
    const unique = new Set(received.accepted.map((a) => a.eventId)).size;
    process.stdout.write(`\r  delivered ${unique} / ${published.size}   `);
    if (unique >= published.size) break;
    await sleep(2000);
}
stop.done = true;
const kills = await monkey;
console.log(`\ndone in ${((Date.now() - started) / 1000).toFixed(1)}s, ${kills} workers killed along the way\n`);

// ---- check 1: nothing lost
const firstArrival = new Map();
for (const a of received.accepted) if (!firstArrival.has(a.eventId)) firstArrival.set(a.eventId, a);
const lost = [...published.keys()].filter((id) => !firstArrival.has(id));
const duplicates = received.accepted.length - firstArrival.size;

// ---- check 2: order per endpoint + key (by first arrival)
let outOfOrder = 0;
const lastSeq = new Map();
for (const a of received.accepted) {
    if (firstArrival.get(a.eventId) !== a) continue;   // skip the at-least-once repeats
    const k = `${a.endpoint}/${a.key}`;
    if ((lastSeq.get(k) ?? 0) > a.seq) outOfOrder++;
    lastSeq.set(k, a.seq);
}

// ---- check 3: fairness, time from publish to first arrival per tenant
const waits = { megastore: [], bookshop: [], cafe: [] };
for (const [id, p] of published) {
    const a = firstArrival.get(id);
    if (a) waits[p.tenant].push(a.at - p.at);
}
const quietP95 = Math.max(pct(waits.bookshop, 95), pct(waits.cafe, 95));
const noisyP95 = pct(waits.megastore, 95);

console.log('receiver counts:', received.counts);
console.log(`lost events:        ${lost.length}`);
console.log(`duplicates:         ${duplicates}  (allowed: at-least-once, same event id, receivers dedupe)`);
console.log(`out of order:       ${outOfOrder}`);
console.log('time to deliver (publish -> first arrival):');
for (const [tenant, list] of Object.entries(waits)) {
    console.log(`  ${tenant.padEnd(10)} p50 ${(pct(list, 50) / 1000).toFixed(1)}s   p95 ${(pct(list, 95) / 1000).toFixed(1)}s   (${list.length} events)`);
}

const fair = quietP95 < noisyP95 / 2;
const ok = lost.length === 0 && outOfOrder === 0 && fair;
console.log(`\nfairness: quiet tenants' p95 is ${fair ? 'well under' : 'NOT under'} half of the noisy tenant's`);
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);
