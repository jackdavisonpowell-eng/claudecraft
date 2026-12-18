// Say something to one bot, the way the watchdog nudges them. Usage: node swarm/tell.mjs <bot number> "<message>"
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), RUNS = path.join(HERE, 'runs');
const { io } = createRequire(path.join(HERE, '..', 'mindcraft', 'package.json'))('socket.io-client');
const run = fs.readFileSync(path.join(RUNS, 'latest.txt'), 'utf8').trim();
const inst = JSON.parse(fs.readFileSync(path.join(RUNS, run, 'manifest.json'), 'utf8')).instances.find(x => x.i === Number(process.argv[2]));
if (!inst || !process.argv[3]) { console.log('which bot, and what?'); process.exit(1); }
const sock = io(`http://localhost:${inst.mindPort}`);
sock.on('connect', () => { sock.emit('send-message', inst.name, { from: 'admin', message: process.argv[3] }); console.log(`told ${inst.name}`); setTimeout(() => process.exit(0), 1000); });
setTimeout(() => { console.log('no connection'); process.exit(1); }, 6000);
