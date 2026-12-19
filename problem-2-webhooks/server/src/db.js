import pg from 'pg';
import fs from 'fs';

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });

// an error with an http status, e.g. httpError(404, 'not found')
export function httpError(status, message) {
    const err = new Error(message);
    err.status = status;
    return err;
}

// run fn inside one transaction: all of it saves, or none of it
export async function tx(fn) {
    const client = await pool.connect();
    try {
        await client.query('begin');
        const result = await fn(client);
        await client.query('commit');
        return result;
    } catch (err) {
        await client.query('rollback');
        throw err;
    } finally {
        client.release();
    }
}

// make the tables. the api and every worker call this on start, so a lock makes
// them take turns (two processes creating the same table at once can error)
export async function migrate() {
    const schema = fs.readFileSync(new URL('../sql/schema.sql', import.meta.url), 'utf8');
    const client = await pool.connect();
    try {
        await client.query('select pg_advisory_lock(42)');
        await client.query(schema);
    } finally {
        await client.query('select pg_advisory_unlock(42)');
        client.release();
    }
}
