import pg from 'pg';

// runs once before all tests: a separate database so the demo data is untouched
export async function setup() {
    const admin = new pg.Client({ connectionString: 'postgres://app:app@localhost:5434/webhooks' });
    await admin.connect();
    const { rowCount } = await admin.query("select 1 from pg_database where datname = 'webhooks_test'");
    if (rowCount === 0) await admin.query('create database webhooks_test');
    await admin.end();

    process.env.DATABASE_URL = 'postgres://app:app@localhost:5434/webhooks_test';
    const { migrate, pool } = await import('../src/db.js');
    await migrate();
    await pool.end();
}
