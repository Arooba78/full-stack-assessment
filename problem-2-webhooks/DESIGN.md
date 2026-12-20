# Webhook delivery - design

## Architecture

```
 tenant app ──POST /api/events──> +-----------+
 (x-api-key)                      |   api     |── insert event + one delivery row per endpoint
                                  +-----------+          (one transaction)
 dashboard <──SSE──────────────────────┘ │
                                         v
                                  +-------------+
                                  |  Postgres   |   deliveries table = the queue
                                  +-------------+
                                    ^  claim (skip locked)  |  write result
                                    |                       v
                            +---------+  +---------+  +---------+
                            | worker  |  | worker  |  | worker  |   any number of them
                            +---------+  +---------+  +---------+
                                    \        |        /
                                     v       v       v
                                customer endpoints (here: the fake receiver)
```

The API only writes rows. Workers loop: claim a batch of due deliveries, send them over HTTP (up to 50 at a time each), write down the result, and repeat. Workers share nothing except Postgres, so you can run as many as you like and kill any of them.

## Data model

- **tenants** - name, and a **sha256 hash** of the API key (never the key itself).
- **endpoints** - url, which event types it wants (`{*}` = all), the signing `secret`, an `old_secret` with its expiry during a rotation, and `state` (ACTIVE / PAUSED) plus `failures` (failures in a row) for the circuit breaker.
- **events** - what the tenant published: type, payload, optional `ordering_key`.
- **deliveries** - one row per (event, endpoint). This is the queue: `status` (PENDING / SUCCEEDED / DEAD), `attempts`, `next_attempt_at`.
- **attempts** - one row per HTTP try: status code, error, duration, the request we sent, and the response (cut to 2 KB). The explorer page reads this.

A partial index on `deliveries (tenant_id, next_attempt_at) where status = 'PENDING'` keeps claiming fast however many finished rows pile up.

## How a delivery moves

1. **Claim.** `update deliveries set next_attempt_at = now() + 20s, attempts = attempts + 1 where id in (select ... for update skip locked)`. Moving `next_attempt_at` forward *is* the lease: no other worker will pick the row up for 20 seconds.
2. **Send.** It's signed and has a 15 s timeout.
3. **Record.** We insert an `attempts` row, then set the delivery to SUCCEEDED, DEAD, or PENDING with a later `next_attempt_at`. Each update has `and status = 'PENDING'`, so a slow worker can't overwrite a result another worker already wrote.

The lease (20 s) must stay longer than the HTTP timeout (15 s). Otherwise a slow but healthy request could be claimed and sent a second time while it's still running.

## Key decisions

**The queue is a Postgres table with `FOR UPDATE SKIP LOCKED`.** Many workers can claim at once without blocking each other or taking the same row. A crash needs no cleanup: the lease just runs out. Rejected options:
- Redis lists, which are fast but would put the events in two places.
- `LISTEN/NOTIFY` as the queue, which loses messages if nobody is listening.
- Advisory locks, which are harder to reason about with many workers.

**At-least-once, not exactly-once.** Exactly-once over HTTP isn't possible: a request can reach the customer and the answer can still get lost. So every retry carries the same `webhook-id` header, and receivers dedupe on it.

**Retry rules** (`retry.js`, a plain function so it's easy to test):

| Response | What we do |
|---|---|
| 2xx | done |
| 408, 429, 5xx, timeout, connection error | retry with exponential backoff and jitter. A 429 respects `Retry-After` (seconds or a date). |
| other 4xx (400, 401, 404, ...) | DEAD straight away. The receiver said no, and asking again won't change that. |
| 8th failed attempt | DEAD |

Backoff is `11 min × 2^(attempt-1) × random(0.5–1.5)`, which spreads 8 tries over about 24 hours. Fast mode (on in docker) uses 1 second as the base, so a demo takes about 2 minutes.

**Ordering per (endpoint, ordering key).** A delivery is only claimable if no *earlier* delivery with the same endpoint and key is still PENDING. That's the `not exists` in `claim.js`. Events without a key go out in parallel. Once an event is DEAD it stops blocking its key, otherwise one bad event would freeze that key forever.

**Fairness between tenants.** Each claim splits the worker's free slots across the tenants that have due work, in rounds. Every tenant gets an equal share, and a tenant that used its whole share can take more of what's left in the next round. So a tenant with 100,000 queued events can't starve one with 5. The tenant order is shuffled each time so nobody is always first.

**Signing**, the same scheme Svix and Standard Webhooks use: `HMAC-SHA256(secret, "<timestamp>.<body>")` in `webhook-signature`, with `webhook-timestamp` and `webhook-id`. Signing the timestamp stops someone replaying an old request later. During a secret rotation we sign with **both** secrets until the old one expires (default 60 minutes), so the customer can switch without missing anything.

**Circuit breaker.** After 20 failures in a row, an endpoint is PAUSED. 429s don't count, because "slow down" isn't "broken". While paused, nothing is sent and its deliveries just wait. Nothing is dropped. Resume sets them all due, and they go out in order.

## Failure modes

**An attempt sent but not yet recorded** (the case the brief asks about). Say a worker sends the request and is then killed with `kill -9` before writing the result. The delivery row still says PENDING, with `next_attempt_at` 20 seconds in the future, and `attempts` was already increased when it was claimed. After 20 seconds the lease runs out, another worker claims it, and it's **sent again** with the same `webhook-id`. So:
- The customer may get it twice and should dedupe on `webhook-id`.
- The crashed try counts towards the 8 attempts, even though there's no `attempts` row for it. That's why `deliveries.attempts` can be higher than the number of rows in `attempts`.

**Worker dies holding a batch.** Same as above for every row in the batch: each comes back after its lease.

**API restarts.** Published events are already committed, and workers carry on.

**Postgres restarts.** Workers' queries fail, they crash, docker restarts them, and they continue from the table.

**Receiver is down.** Retries back off. If it stays down, the breaker pauses the endpoint, and the tenant sees a warning on the dashboard with how many events are waiting.

**Chaos run result**: 20,000 events, a worker killed every 8 seconds (17 kills). 0 lost, 0 out of order, 352 duplicates (the sent-but-not-recorded case above, as expected). The quiet tenants' p95 latency was about 9 s, against about 106 s for the noisy one.

## Throughput

There's no benchmark (it was a stretch goal). What would limit it, in order:
1. **Receiver latency.** Each worker has 50 requests in flight, so a receiver that takes 1 s caps one worker at about 50 deliveries/second. More workers or a higher `CONCURRENCY` raise that directly. The fake receiver is slow on purpose (10% of requests take up to 10 s), so the chaos run says nothing about raw speed.
2. **Postgres writes.** Each delivery costs about four writes: the claim, the attempts insert, the status update and the breaker update. Batching the result writes would be the first fix.
3. **The ordering check** (`not exists` on earlier rows with the same key) gets heavier when one key has a long backlog.

## Known limitations

- Replaying a DEAD delivery can break order. It goes back to PENDING while later events with the same key may already have been delivered.
- The breaker is per endpoint and only pauses. There's no automatic half-open probe: a human presses Resume.
- Old attempts and events are never cleaned up.
- The attempts table can show fewer rows than `attempts` after a crash (see above).
- API keys are hashed with plain sha256. That's fine for long random keys, but not for passwords.
- The stretch goals (payload transformation and filter rules, a real benchmark) are not done. The only filter is the per-endpoint event type list.

## With another week

- An automatic half-open breaker: after a cool-down, try one request before resuming everything.
- Retention: archive or delete SUCCEEDED deliveries and old attempts after N days, or partition the tables by month.
- Batch the result writes, and measure a real deliveries/second number with a fast receiver.
- Per-endpoint filter rules (for example `amount > 1000`) evaluated at fan-out time.
- A replay option that keeps order, by holding back later events with the same key until the replayed one is done.
