import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { pool } from '../src/db.js';
import { publishEvent } from '../src/publish.js';
import { claimDeliveries } from '../src/claim.js';
import { resumeEndpoint } from '../src/breaker.js';
import { resetDb, ids, delivery } from './helpers.js';

let t;
beforeEach(async () => {
    await resetDb();
    t = await ids();
});
afterAll(() => pool.end());

const publish = (tenant, extra = {}) => publishEvent(t[tenant].tenantId, { type: 'order.paid', payload: {}, ...extra });
const finish = (id) => pool.query("update deliveries set status = 'SUCCEEDED' where id = $1", [id]);

describe('publishing', () => {
    it('fans out to every endpoint that wants the type, and only those', async () => {
        await pool.query("insert into endpoints (tenant_id, url, event_types, secret) values ($1, 'http://test-extra', '{user.created}', 's')", [t.bookshop.tenantId]);
        expect((await publish('bookshop')).deliveries).toBe(1);                       // only the {*} one
        expect((await publish('bookshop', { type: 'user.created' })).deliveries).toBe(2); // both
    });

    it('bad input is rejected and nothing is saved', async () => {
        await expect(publishEvent(t.bookshop.tenantId, { payload: {} })).rejects.toThrow('type is required');
        const { rows } = await pool.query('select count(*)::int as n from events');
        expect(rows[0].n).toBe(0);
    });
});

describe('claiming', () => {
    it('5 workers claiming at once never get the same delivery', async () => {
        for (let i = 0; i < 60; i++) await publish('bookshop');
        const batches = await Promise.all([1, 2, 3, 4, 5].map(() => claimDeliveries(20)));
        const claimed = batches.flat().map((d) => d.id);
        expect(new Set(claimed).size).toBe(claimed.length);
        expect(claimed.length).toBe(60);
    });

    it('a claimed delivery is leased: nobody else gets it, until the lease runs out (worker crashed)', async () => {
        const { id } = (await publish('bookshop')) && (await delivery(1));
        expect((await claimDeliveries(10)).map((d) => d.id)).toEqual([id]);
        expect(await claimDeliveries(10)).toEqual([]);                   // leased

        // the worker was killed: nothing updates the row, the lease time passes
        await pool.query("update deliveries set next_attempt_at = now() - interval '1 second' where id = $1", [id]);
        const again = await claimDeliveries(10);
        expect(again.map((d) => d.id)).toEqual([id]);                    // picked up again
        expect(again[0].attempts).toBe(2);                               // and counted as a new try
    });

    it('same ordering key goes one at a time, other keys are not blocked', async () => {
        await publish('bookshop', { orderingKey: 'K' });   // delivery 1
        await publish('bookshop', { orderingKey: 'K' });   // delivery 2
        await publish('bookshop', { orderingKey: 'L' });   // delivery 3
        await publish('bookshop');                         // delivery 4, no key

        const first = (await claimDeliveries(10)).map((d) => d.id).sort();
        expect(first).toEqual(['1', '3', '4']);        // 2 waits behind 1

        await finish(1);
        expect((await claimDeliveries(10)).map((d) => d.id)).toEqual(['2']);
    });

    it('a delivery stuck in retries blocks only its own key', async () => {
        await publish('bookshop', { orderingKey: 'K' });
        await publish('bookshop', { orderingKey: 'K' });
        await publish('bookshop', { orderingKey: 'L' });
        await pool.query("update deliveries set next_attempt_at = now() + interval '1 hour' where id = 1"); // K1 retrying later
        expect((await claimDeliveries(10)).map((d) => d.id)).toEqual(['3']);
    });

    it('fair: a quiet tenant is served even behind a big backlog', async () => {
        await pool.query(
            `with ev as (insert into events (tenant_id, type, payload) select $1, 'bulk', '{}' from generate_series(1, 500) returning id)
             insert into deliveries (event_id, endpoint_id, tenant_id) select id, $2, $1 from ev`,
            [t.megastore.tenantId, t.megastore.endpointId]
        );
        await publish('bookshop');
        await publish('bookshop');
        const batch = await claimDeliveries(10);
        expect(batch.filter((d) => d.tenant_id === t.bookshop.tenantId)).toHaveLength(2);
        expect(batch).toHaveLength(10);                // the rest of the slots go to noisy
    });

    it('a paused endpoint keeps its deliveries waiting; resume sends them', async () => {
        await pool.query("update endpoints set state = 'PAUSED' where id = $1", [t.bookshop.endpointId]);
        await publish('bookshop');
        await publish('bookshop');
        expect(await claimDeliveries(10)).toEqual([]);
        const resumed = await resumeEndpoint(t.bookshop.tenantId, t.bookshop.endpointId);
        expect(resumed.waiting).toBe(2);
        expect(await claimDeliveries(10)).toHaveLength(2);
    });

    it('a tenant cannot resume another tenant\'s endpoint', async () => {
        expect(await resumeEndpoint(t.cafe.tenantId, t.bookshop.endpointId)).toBeNull();
    });
});
