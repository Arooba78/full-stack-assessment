# Flash sale - design

## Architecture

```
  browser (shop / admin)
     |   REST + server-sent events
     v
  +------------------+   POST /pay (fire and forget)   +---------------+
  |  server          | ------------------------------> | payment-mock  |
  |  Express         | <------------------------------ |               |
  |  + expiry job    |   signed webhook (later)        +---------------+
  +------------------+
     |   one transaction per request
     v
  +------------------+
  |  Postgres        |  LISTEN/NOTIFY -> server -> SSE to every open page
  +------------------+
```

A shopper reserves a unit, which becomes a 10 minute hold. Checkout asks the payment provider to charge, and the result comes back later as a webhook. A background job expires holds that run out. Every stock change fires a Postgres `NOTIFY`, and the server pushes it to open pages over SSE, so stock updates live.

## Data model

- **products** - `total`, `available`, `held`, `sold`. A check constraint keeps `available >= 0`. At all times `available + held + sold = total`.
- **reservations** - who, which product, how many, `state`, `expires_at`, `payment_attempt`.
- **audit_log** - one row per state change: from, to and why. The admin page shows this.
- **idempotency_keys** - `(user, endpoint, key)` with the request body and the saved response.
- **webhook_events** - ids of payment webhooks already handled, so a duplicate is handled once.

Reservation states:

```
HELD ──> PAYMENT_PENDING ──> CONFIRMED
 │  \            │   \
 │   \           │    └──> FAILED ───> REFUNDED
 │    \          └──> EXPIRED ───────> REFUNDED
 │     └──> EXPIRED
 └──> RELEASED (cancelled)
```

Any move not in that picture is refused in `states.js`. Every move also shifts the units: back to `available` (released, expired, failed) or over to `sold` (confirmed).

## Key decisions

**One conditional UPDATE instead of locks or Redis.**
```sql
update products set available = available - $1, held = held + $1
where id = $2 and available >= $1
```
If it updates 0 rows, the product is sold out. Postgres takes a row lock for the update, so two buyers can never both take the last unit. Rejected options:
- A Redis counter would be fast, but then stock lives in two places and they can drift apart.
- `SELECT ... FOR UPDATE` followed by a check works too, but it's two round trips and easier to get wrong.

**The per-person limit (max 2) is checked after taking the units, in the same transaction.** At that point we hold the product row lock, so two tabs from the same user can't both pass the check. If the limit is broken, the transaction rolls back and the units go back.

**Idempotency keys stored in the same transaction as the work.** The key insert uses `on conflict do nothing`. A second request with the same key waits for the first to finish, then gets the saved answer. If the work fails, the key rolls back too, so a retry really retries. Reusing a key with a different body returns 422.

**Payment is asynchronous.** We never treat the `/pay` call's answer as the truth. Only the signed webhook moves the reservation forward. If the provider hangs, we give up after 5 s and the reservation stays `PAYMENT_PENDING` until a webhook arrives, the user presses retry, or the hold expires.

**Each payment try gets an attempt number.** This lets us recognise a late "failed" from an old try and ignore it.

**Expiry is a polling job (every second) using `for update skip locked`.** `expires_at` lives in the database, so after a restart the first tick catches up. With `skip locked`, a row in the middle of checkout is left for the next tick instead of blocking. Rejected: `setTimeout` per hold, which is lost on restart.

**SSE, not WebSockets.** Updates only go one way here, and SSE reconnects by itself.

## Edge cases

**Payment succeeds after the hold has already expired** (the one the brief asks about). By then the units are back in stock, and maybe someone else bought them. We don't take them back. The reservation goes `EXPIRED -> REFUNDED` and the audit log says "paid after the hold ended". The customer is owed their money back and nobody is oversold.

**Duplicate webhook.** Its `event_id` is already in `webhook_events`, so it's ignored.

**Out-of-order webhooks** ("failed" arrives after "succeeded"). Success is kept and the late failure is only written to the audit log.

**A second success for the same reservation** (two attempts both charged). The audit log records "extra charge, needs refund".

**Bad signature.** The webhook gets a 401. The HMAC is compared with `timingSafeEqual`.

## Failure modes

- **Server crashes in the middle of a request.** The transaction rolls back and nothing half-done is saved. The client retries with the same idempotency key.
- **Server is down for a while.** Holds still have their `expires_at`. The first expiry tick after restart releases them.
- **Payment provider is down.** Checkouts stay pending, then expire, and the stock comes back.
- **Postgres is down.** Everything fails. There's no fallback, on purpose: Postgres is the single source of truth.

## Known limitations

- There's no real login. `x-user-id` is a random id kept in the browser, so anyone can claim to be anyone.
- REFUNDED is only a state. Nothing actually calls a refund API.
- The payment mock keeps "already charged" in memory, so restarting it forgets.
- One product only, and the per-person limit is hard coded at 2.
- Old `idempotency_keys` and `webhook_events` rows are never cleaned up.
- The stretch goals are not done: the waitlist, and rate limiting per user and per IP. A bot can still make lots of fake users.

## With another week

- Real auth, so the per-person limit means something.
- An actual refund call to the provider, with retries, for REFUNDED and "extra charge".
- The waitlist: when a hold expires, reserve the unit for the first person waiting and tell them live. It fits on top of the expiry job, in the same transaction that releases the units.
- Rate limiting per user and per IP, for example a token bucket in Postgres or Redis. It slows bots down but doesn't stop someone with many IPs.
- A cleanup job for old idempotency keys and webhook ids.
- A proper load test with a ramp, latency percentiles, and several products at once.
