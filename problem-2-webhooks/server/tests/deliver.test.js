import { describe, it, expect, beforeEach, beforeAll, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { publishEvent } from '../src/publish.js';
import { claimDeliveries } from '../src/claim.js';
import { deliver } from '../src/deliver.js';
import { verify } from '../src/sign.js';
import { resetDb, ids, setUrl, delivery, fakeCustomer } from './helpers.js';

let t;
let customer;
beforeAll(async () => { customer = await fakeCustomer(); });
afterAll(async () => { customer.close(); await pool.end(); });
beforeEach(async () => {
    await resetDb();
    t = await ids();
    await setUrl(t.bookshop.endpointId, customer.url);
    customer.received.length = 0;
    customer.reply(() => ({ status: 200 }));
});

// publish one bookshop event and run it through one try
async function oneTry() {
    await publishEvent(t.bookshop.tenantId, { type: 'order.paid', payload: { n: 1 } });
    const [d] = await claimDeliveries(1);
    await deliver(d);
    return delivery(d.id);
}

describe('delivering', () => {
    it('2xx: succeeded, signed, and the try is recorded', async () => {
        const d = await oneTry();
        expect(d.status).toBe('SUCCEEDED');
        const { headers, body } = customer.received[0];
        expect(headers['webhook-id']).toBe(d.event_id);
        expect(verify(t.bookshop.secret, headers, body)).toBe(true);
        const { rows } = await pool.query('select status_code, request_headers from attempts where delivery_id = $1', [d.id]);
        expect(rows[0].status_code).toBe(200);
    });

    it('500: stays pending and is scheduled for later', async () => {
        customer.reply(() => ({ status: 500 }));
        const d = await oneTry();
        expect(d.status).toBe('PENDING');
        expect(new Date(d.next_attempt_at) > new Date()).toBe(true);
    });

    it('400: dead straight away', async () => {
        customer.reply(() => ({ status: 400 }));
        expect((await oneTry()).status).toBe('DEAD');
    });

    it('429 with Retry-After: 30 waits about 30 seconds', async () => {
        customer.reply(() => ({ status: 429, headers: { 'retry-after': '30' } }));
        const d = await oneTry();
        const wait = (new Date(d.next_attempt_at) - Date.now()) / 1000;
        expect(wait).toBeGreaterThan(27);
        expect(wait).toBeLessThan(31);
    });

    it('the 8th failure sends it to the dead letters', async () => {
        customer.reply(() => ({ status: 500 }));
        await publishEvent(t.bookshop.tenantId, { type: 'x', payload: {} });
        await pool.query('update deliveries set attempts = 7');
        const [d] = await claimDeliveries(1);
        await deliver(d);
        expect((await delivery(d.id)).status).toBe('DEAD');
    });

    it('sent but not recorded (worker killed): sent again with the SAME webhook-id', async () => {
        await publishEvent(t.bookshop.tenantId, { type: 'order.paid', payload: {} });
        const [first] = await claimDeliveries(1);
        await deliver(first);
        // pretend the worker died before writing "succeeded": undo it and let the lease run out
        await pool.query("update deliveries set status = 'PENDING', next_attempt_at = now() - interval '1 second' where id = $1", [first.id]);
        const [again] = await claimDeliveries(1);
        await deliver(again);
        expect(customer.received).toHaveLength(2);
        expect(customer.received[0].headers['webhook-id']).toBe(customer.received[1].headers['webhook-id']);
    });

    it('circuit breaker: failures in a row pause the endpoint (threshold 3 in tests)', async () => {
        customer.reply(() => ({ status: 500 }));
        for (let i = 0; i < 3; i++) await oneTry();
        const { rows } = await pool.query('select state, failures from endpoints where id = $1', [t.bookshop.endpointId]);
        expect(rows[0]).toEqual({ state: 'PAUSED', failures: 3 });
    });

    it('429s do not trip the breaker, a success resets the count', async () => {
        customer.reply(() => ({ status: 429, headers: { 'retry-after': '1' } }));
        for (let i = 0; i < 4; i++) await oneTry();
        customer.reply(() => ({ status: 500 }));
        await oneTry();
        customer.reply(() => ({ status: 200 }));
        await oneTry();
        const { rows } = await pool.query('select state, failures from endpoints where id = $1', [t.bookshop.endpointId]);
        expect(rows[0]).toEqual({ state: 'ACTIVE', failures: 0 });
    });
});
