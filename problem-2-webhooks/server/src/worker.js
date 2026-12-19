import { migrate } from './db.js';
import { hostname } from 'os';

// each worker gets a name so we can see who is holding which delivery
export const workerId = `${hostname()}-${process.pid}`;

await migrate();
console.log('worker started', workerId);

// the delivery loop comes in a later commit. for now: stay alive
setInterval(() => {}, 60000);
