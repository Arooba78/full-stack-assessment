import { createHmac, timingSafeEqual } from "node:crypto";
import { tx, httpError } from "./db.js";
import { transition, writeAudit, canTransition } from "./states.js";

const PAYMENTS_URL = process.env.PAYMENTS_URL || 'http://localhost:4000';
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || 'dev-secret';

// checkout: HELD -> PAYMENT_PENDING, or a retry while still pending.
// runs inside the idempotency tx
export async function startPayment(client, userId, id) {
    const { rows } = await client.query(
        'select *, expires_at <= now() as too_late from reservations where id = $1 for update',
        [id]
    );
    const r = rows[0];
    if (!r || r.user_id !== userId) {
        throw httpError(404, 'Not found');
    }
    if (r.state !== 'HELD' && r.state !== 'PAYMENT_PENDING') {
        throw httpError(409, `can't pay for a ${r.state} reservation`);
    }
    if (r.too_late) {
        throw httpError(409, 'hold expired');
    }

    // every try gets a new number, so late webhooks from old tries can be spotted
    const attempt = r.payment_attempt + 1;
    await client.query('update reservations set payment_attempt = $1 where id = $2', [attempt, id]);

    if (r.state === 'HELD') {
        await transition(client, id, 'PAYMENT_PENDING', `checkout, attempt ${attempt}`);
    } else {
        await writeAudit(client, id, 'PAYMENT_PENDING', 'PAYMENT_PENDING', `payment retried, attempt ${attempt}`);
    }
    return { id: r.id, state: 'PAYMENT_PENDING', payment_attempt: attempt, expires_at: r.expires_at };
}

// ask the provider to charge. fire and forget: the answer comes later as a webhook.
// if the provider hangs we give up after 5s, the reservation stays PAYMENT_PENDING
// until a webhook arrives, the user retries, or the hold expires
export function requestPayment(payment) {
    fetch(`${PAYMENTS_URL}/pay`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reservationId: payment.id, attempt: payment.payment_attempt }),
        signal: AbortSignal.timeout(5000),
    }).catch((err) => console.error('payment request failed', err.message));
}

// the webhook is real only if its HMAC matches what we compute with our secret
export function validSignature(rawBody, signature = '') {
    const expected = createHmac('sha256', WEBHOOK_SECRET).update(rawBody).digest('hex');
    const a = Buffer.from(expected);
    const b = Buffer.from(signature);
    // timingSafeEqual: compare without leaking how many characters matched
    return a.length === b.length && timingSafeEqual(a, b);
}

// event = { eventId, reservationId, attempt, status: 'succeeded' | 'failed' }
export async function handlePaymentEvent(event) {
    return tx(async (client) => {
        // 1. same event twice? handle it once
        const fresh = await client.query(
            'insert into webhook_events (event_id) values ($1) on conflict do nothing',
            [event.eventId]
        );
        if (fresh.rowCount === 0) {
            return 'duplicate';
        }

        // 2. lock the reservation so two webhooks can't change it at the same time
        const { rows } = await client.query('select * from reservations where id = $1 for update', [event.reservationId]);
        const r = rows[0];
        if (!r) {
            return 'unknown reservation';
        }

        if (event.status === 'succeeded') {
            // money arrived. any attempt's success counts, not only the latest one
            if (r.state === 'PAYMENT_PENDING') {
                await transition(client, r.id, 'CONFIRMED', `payment succeeded, attempt ${event.attempt}`);
                return 'confirmed';
            }
            // paid after the hold ended and the units went back to stock (maybe to someone else)
            if (canTransition(r.state, 'REFUNDED')) {
                await transition(client, r.id, 'REFUNDED', `paid after the hold ended, attempt ${event.attempt}`);
                return 'refunded';
            }
            // already paid by another attempt (or already refunded): this is a second charge
            await writeAudit(client, r.id, r.state, r.state, `extra charge from attempt ${event.attempt}, needs refund`);
            return 'extra charge';
        }

        if (event.status === 'failed') {
            // an old try failed but a newer one is still running: ignore it
            if (event.attempt < r.payment_attempt) {
                await writeAudit(client, r.id, r.state, r.state, `old attempt ${event.attempt} failed, ignored`);
                return 'stale';
            }
            if (r.state === 'PAYMENT_PENDING') {
                await transition(client, r.id, 'FAILED', `payment failed, attempt ${event.attempt}`);
                return 'failed';
            }
        }

        // e.g. "failed" arriving after "succeeded" (out of order): keep the success
        await writeAudit(client, r.id, r.state, r.state, `${event.status} event ignored, attempt ${event.attempt}`);
        return 'ignored';
    });
}
