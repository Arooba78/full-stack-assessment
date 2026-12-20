# Webhook delivery

Tenants publish events through an API. Workers deliver them to each tenant's endpoint with retries, HMAC signatures and per-key ordering. If one tenant floods the system, the others still get their webhooks on time. The queue is just Postgres, with no queue library.

## Run

```
docker compose up --build
```

| What | Where |
|---|---|
| Dashboard | http://localhost:5174 |
| API | http://localhost:3002 |
| Fake receiver | http://localhost:4100 |
| Postgres | localhost:5434 (app / app) |

Seeded tenants are `bookshop`, `cafe` and `megastore`, with API keys `key_bookshop`, `key_cafe` and `key_megastore`. Each has one endpoint pointing at the fake receiver. Pick a tenant from the dropdown on the dashboard.

## What's in here

- `server/` - the API (`src/api.js`) and the worker (`src/worker.js`). Both use the same Postgres tables as the queue.
- `receiver/` - a fake customer server. It's slow sometimes, fails about 10% of requests, sometimes says 429, and has an outage switch.
- `web/` - the dashboard, the event explorer and the dead-letter page (React + Vite).
- `chaos/` - the big test from the brief.

In docker the worker runs in fast mode: retries are spread over about 2 minutes instead of about 24 hours, so you can watch them happen.

## Things to try

Send an event:

```
curl -X POST localhost:3002/api/events -H 'x-api-key: key_bookshop' -H 'content-type: application/json' \
  -d '{"type": "order.created", "payload": {"id": 1}, "orderingKey": "order-1"}'
```

Take the receiver down and watch retries pile up. After 20 failures in a row the endpoint pauses (the circuit breaker). Resume it from the dashboard:

```
curl -X POST localhost:4100/control -H 'content-type: application/json' -d '{"outage": true}'
curl -X POST localhost:4100/control -H 'content-type: application/json' -d '{"outage": false}'
```

The explorer shows every attempt for an event: status code, response and timing. From the dead-letter page you can replay failed deliveries.

## Tests

Start the stack first. The tests use their own `webhooks_test` database.

```
cd server && npm install && npm test
```

Chaos run: 20,000 events, with one tenant sending 90% of them, while a random worker gets `kill -9` every 8 seconds. At the end it checks nothing was lost, order held within each key, and the quiet tenants weren't stuck behind the noisy one. It takes a few minutes.

```
docker compose up -d --build --scale worker=3
node chaos/run.mjs
```

## Reset

```
docker compose down -v
```

Why it's built this way is in [DESIGN.md](DESIGN.md).
