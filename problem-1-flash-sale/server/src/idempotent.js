import { tx, httpError } from "./db.js";

// same key -> same answer, and the work runs only once
export async function idempotent(userId, endpoint, key, body, work) {
    if (!key) {
        throw httpError(400, 'idempotency-key header is missing');
    }
    const request = JSON.stringify(body);

    return tx(async (client) => {
        // 1. save the key. if the same key is still running, this line waits for it
        const saved = await client.query(
            'insert into idempotency_keys (user_id, endpoint, key, request) values ($1, $2, $3, $4) on conflict do nothing',
            [userId, endpoint, key, request]
        );

        // 2. key was already there: send back the saved answer
        if (saved.rowCount === 0) {
            const { rows } = await client.query(
                'select * from idempotency_keys where user_id = $1 and endpoint = $2 and key = $3',
                [userId, endpoint, key]
            );
            if (rows[0].request !== request) {
                throw httpError(422, 'this key was already used for a different request');
            }
            // replayed: true tells the caller nothing new happened (e.g. don't charge again)
            return { status: rows[0].response_status, body: rows[0].response_body, replayed: true };
        }

        // 3. first time: do the work, then save its answer.
        // same tx, so if the work fails the key is undone too and can be retried
        const result = await work(client);
        await client.query(
            'update idempotency_keys set response_status = $4, response_body = $5 where user_id = $1 and endpoint = $2 and key = $3',
            [userId, endpoint, key, result.status, JSON.stringify(result.body)]
        );
        return result;
    });
}
