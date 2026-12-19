import { tx, httpError } from "./db.js";

// which state can go to which. anything not listed here is rejected
const transitions = {
    HELD: ['PAYMENT_PENDING', 'RELEASED', 'EXPIRED'],
    PAYMENT_PENDING: ['CONFIRMED', 'FAILED', 'EXPIRED'],
    EXPIRED: ['REFUNDED'], // paid after the hold ended
    FAILED: ['REFUNDED'],
    CONFIRMED: [],
    RELEASED: [],
    REFUNDED: [],
};

export function canTransition(from, to) {
    return transitions[from].includes(to);
}

export async function writeAudit(client, reservationId, from, to, reason) {
    await client.query(
        'insert into audit_log (reservation_id, from_state, to_state, reason) values ($1, $2, $3, $4)',
        [reservationId, from, to, reason]
    );
}
export async function transition(client, id, to, reason) {
    const { rows } = await client.query('select * from reservations where id = $1 for update', [id]);
    const r = rows[0];
    if (!r) {
        throw httpError(404, 'reservation not found');
    }
    if (!canTransition(r.state, to)) {
        throw httpError(409, `can't go from ${r.state} to ${to}`);
    }

    await client.query('update reservations set state = $1 where id = $2', [to, id]);

    // move the units to match the new state
    if (to === 'RELEASED' || to === 'EXPIRED' || to === 'FAILED') {
        // held -> back to available
        await client.query('update products set held = held - $1, available = available + $1 where id = $2', [r.quantity, r.product_id]);
    }
    if (to === 'CONFIRMED') {
        await client.query('update products set held = held - $1, sold = sold + $1 where id = $2', [r.quantity, r.product_id]);
    }
    // REFUNDED

    await writeAudit(client, id, r.state, to, reason);
    return { ...r, state: to };
}

// expire every hold whose time is up.
// skip locked: rows busy in another transaction are left for the next tick
export async function expireHolds() {
    return tx(async (client) => {
        const { rows } = await client.query(
            `select id from reservations
             where state in ('HELD', 'PAYMENT_PENDING') and expires_at <= now()
             order by expires_at
             limit 100
             for update skip locked`
        );
        for (const row of rows) {
            await transition(client, row.id, 'EXPIRED', 'hold expired');
        }
        return rows.length;
    });
}

// runs every second. expires_at lives in the db, so after a restart
// the first tick catches up on everything that expired while we were down
export function startExpiryJob() {
    return setInterval(() => {
        expireHolds().catch((err) => console.error('expiry job failed', err));
    }, 1000);
}
