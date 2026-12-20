import { it, expect, beforeAll, afterAll, onTestFinished } from 'vitest';
import { pool } from '../src/db.js';
import { server } from '../src/server.js';
import { loadBoard } from '../src/board.js';
import { createClient } from '../../shared/client.js';
import { visibleColumns, visibleCards, positionBetween } from '../../shared/apply.js';
import { resetDb } from './helpers.js';

const OPS = 1200;
const USERS = ['ali', 'sara', 'omar'];

const seed = Number(process.env.SEED ?? Math.floor(Math.random() * 1e9));
let s = seed;
const random = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const pick = (list) => list[Math.floor(random() * list.length)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let url;
beforeAll(async () => {
    await new Promise((r) => server.listen(0, r));
    url = `ws://localhost:${server.address().port}/ws`;
    await resetDb();
    await pool.query("update board_members set role = 'editor' where user_id = 'omar'");
});
afterAll(async () => {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    await pool.end();
});

const memoryStorage = () => {
    const data = new Map();
    return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
};

let made = 0;
function randomChange(view) {
    const columns = visibleColumns(view);
    const cards = columns.flatMap((c) => visibleCards(view, c.id));
    const deadCards = Object.values(view.cards).filter((c) => c.deleted);
    const deadColumns = Object.values(view.columns).filter((c) => c.deleted);
    const spotIn = (columnId) => {
        const list = visibleCards(view, columnId);
        const i = Math.floor(random() * (list.length + 1));
        return positionBetween(list[i - 1]?.position, list[i]?.position);
    };
    const roll = random();

    if (roll < 0.25 || cards.length < 3) {
        const column = pick(columns);
        return { type: 'addCard', cardId: `card-${seed}-${made}`, columnId: column.id, title: `Card ${made}`, position: spotIn(column.id) };
    }
    if (roll < 0.5) {
        const column = pick(columns);
        return { type: 'moveCard', cardId: pick(cards).id, columnId: column.id, position: spotIn(column.id) };
    }
    if (roll < 0.75) {
        const field = pick(['title', 'description', 'assignee', 'dueDate']);
        const value = { title: `Edit ${made}`, description: `note ${made}`, assignee: pick(USERS), dueDate: `2027-0${1 + Math.floor(random() * 9)}-15` }[field];
        return { type: 'updateCard', cardId: pick(cards).id, fields: { [field]: value } };
    }
    if (roll < 0.85) return { type: 'deleteCard', cardId: pick(cards).id };
    if (roll < 0.9 && deadCards.length) return { type: 'restoreCard', cardId: pick(deadCards).id };
    if (roll < 0.93 && columns.length > 2) return { type: 'deleteColumn', columnId: pick(columns).id };
    if (roll < 0.96 && deadColumns.length) return { type: 'restoreColumn', columnId: pick(deadColumns).id };
    if (roll < 0.98) return { type: 'renameColumn', columnId: pick(columns).id, title: `Column ${made}` };
    return { type: 'addColumn', columnId: `col-${seed}-${made}`, title: `New ${made}`, position: columns.length + random() };
}

async function until(check) {
    for (let i = 0; i < 500; i++) {
        if (check()) return true;
        await sleep(20);
    }
    return false;
}

it(`${USERS.length} clients making ${OPS} random changes and undos, some offline, all end up with the same board`, async () => {
    console.log(`simulation seed: ${seed}   (rerun with SEED=${seed} npm test)`);
    const clients = USERS.map((userId) => createClient({ url, boardId: 1, userId, storage: memoryStorage() }));
    onTestFinished(() => clients.forEach((c) => c.setOnline(false)));
    await until(() => clients.every((c) => c.state.online));

    let wentOffline = 0;
    while (made < OPS) {
        const client = pick(clients);
        if (random() < 0.02) {
            if (client.state.wantOnline) wentOffline++;
            client.setOnline(!client.state.wantOnline);
        }
        const error = random() < 0.05 ? client.undo() : client.change(randomChange(client.state.view));
        if (!error) made++;
        if (random() < 0.1) await sleep(Math.floor(random() * 8));
    }

    clients.forEach((c) => c.setOnline(true));
    const settled = await until(() => {
        const seqs = clients.map((c) => c.state.view?.seq);
        return clients.every((c) => c.state.online && c.state.pending.length === 0) && new Set(seqs).size === 1;
    });
    expect(settled, `clients never settled, seed ${seed}`).toBe(true);

    const saved = await loadBoard(1);
    const rejected = clients.reduce((n, c) => n + c.state.rejected.length, 0);
    console.log(`made ${made} changes, ${saved.seq} applied, ${rejected} rejected (e.g. edits to cards someone deleted), ${wentOffline} offline spells, ${Object.keys(saved.cards).length} cards`);

    expect(saved.seq + rejected, `every change was either applied or reported, seed ${seed}`).toBe(made);
    for (const client of clients) {
        expect(client.state.view, `client differs from the server, seed ${seed}`).toEqual(saved);
        expect(client.state.presence).toHaveLength(USERS.length);
    }
}, 120000);
