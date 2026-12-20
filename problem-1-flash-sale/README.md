# Flash sale

A flash sale for 100 hoodies. Lots of people try to buy at the same moment, and the goal is simple: never sell more than we have, and never charge anyone twice.

## Run

```
docker compose up --build
```

| What | Where |
|---|---|
| Shop | http://localhost:5173 |
| Admin | http://localhost:5173/admin |
| API | http://localhost:3001 |
| Postgres | localhost:5432 (app / app) |

The seed is one product, "Limited Edition Hoodie", with 100 in stock. There's no login: each browser gets a random shopper id, sent as the `x-user-id` header.

## What's in here

- `server/` - Express API. Reservations, checkout, the payment webhook, and a job that expires old holds.
- `payment-mock/` - a fake payment provider that misbehaves on purpose: it declines 20% of payments, times out 10%, sends some webhooks twice and some out of order.
- `web/` - the shop and the admin page (React + Vite).
- `load-test/` - fires a burst of reservations at once.

## Things to try

1. Reserve a hoodie in the shop. Stock drops at once and you get a 10 minute hold.
2. Check out. The mock fails on purpose sometimes, so you'll see both successful and declined payments. A declined payment puts the hoodie back in stock. If the provider just doesn't answer, you get a "Retry payment" button.
3. Open the same page in a second browser and watch the stock number change live.
4. Open the admin page to see every reservation and its full history.

## Tests

Start the stack first. The tests use their own `flash_sale_test` database, so your demo data isn't touched.

```
cd server && npm install && npm test
```

Load test: 2,000 reservations at once against 100 units, then it checks the stock adds up and nothing was oversold.

```
node load-test/run.mjs 2000
```

## Reset

```
docker compose down -v
```

This wipes the database. The next `up` starts again from the seed.

Why it's built this way is in [DESIGN.md](DESIGN.md).
