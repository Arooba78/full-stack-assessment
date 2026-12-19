import { hostname } from 'os';
import { fileURLToPath } from 'url';
import { migrate } from './db.js';
import { claimDeliveries } from './claim.js';
import { deliver } from './deliver.js';

// how many http requests one worker sends at the same time
const CONCURRENCY = Number(process.env.CONCURRENCY || 20);
export const workerId = `${hostname()}-${process.pid}`;

let running = 0;
let stopping = false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function loop() {
    while (!stopping) {
        const free = CONCURRENCY - running;
        const batch = free > 0 ? await claimDeliveries(free) : [];
        for (const delivery of batch) {
            running++;
            deliver(delivery)
                .catch((err) => console.error('delivery', delivery.id, 'crashed:', err.message))
                .finally(() => running--);
        }
        // nothing to do (or all slots busy): wait a little before asking again
        if (batch.length === 0) await sleep(200);
    }
}

process.on('SIGTERM', async () => {
    stopping = true;
    while (running > 0) await sleep(100);
    process.exit(0);
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    await migrate();
    console.log('worker started', workerId);
    loop().catch((err) => {
        console.error('worker loop crashed', err);
        process.exit(1);   // docker restarts it
    });
}
