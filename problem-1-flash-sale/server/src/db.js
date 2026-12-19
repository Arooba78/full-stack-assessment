import pg from "pg";


export const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
})

// an error with an http status, e.g. httpError(409, 'sold out')
export function httpError(status, message) {
    const err = new Error(message);
    err.status = status;
    return err;
}

export async function tx(fn){
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
    }
    catch (err) {
        await client.query('ROLLBACK');
        throw err;
    }
    finally {
        client.release();
    }

}