import pg from 'pg';

export async function setup() {
    const admin = new pg.Client({ connectionString: 'postgres://app:app@localhost:5435/board' });
    await admin.connect();
    const { rowCount } = await admin.query("select 1 from pg_database where datname = 'board_test'");
    if (rowCount === 0) await admin.query('create database board_test');
    await admin.end();
}
