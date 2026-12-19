import { tx, httpError } from './db.js';
export async function publishEvent(tenantId, { type, payload, orderingKey }) {
    if (typeof type !== 'string' || type === '') {
        throw httpError(400, 'type is required');
    }
    if (payload === undefined) {
        throw httpError(400, 'payload is required');
    }

    return tx(async (client) => {
        const { rows } = await client.query(
            'insert into events (tenant_id, type, payload, ordering_key) values ($1, $2, $3, $4) returning *',
            [tenantId, type, JSON.stringify(payload), orderingKey ?? null]
        );
        const event = rows[0];

        // fan out: every endpoint of this tenant that wants this type (or everything).
        // paused endpoints get the row too, it just waits until they're resumed
        const fanout = await client.query(
            `insert into deliveries (event_id, endpoint_id, tenant_id, ordering_key)
             select $1, id, tenant_id, $2 from endpoints
             where tenant_id = $3 and ($4 = any(event_types) or '*' = any(event_types))`,
            [event.id, event.ordering_key, tenantId, type]
        );

        return { id: event.id, type: event.type, deliveries: fanout.rowCount };
    });
}
