// Change settings of running swarm bots without restarting their worlds.
// Only the bot process restarts; Mindcraft reloads its memory and goal.
// Usage: node swarm/configure.mjs [--viewer] [--trace] [bot numbers, default all]
//   --viewer  live 3D view at http://localhost:<3000+i>
//   --trace   JSONL of every LLM call and action to runs/<run>/world-<i>/trace.jsonl
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(HERE, '..', 'mindcraft', 'package.json'));
const { io } = require('socket.io-client');

const args = process.argv.slice(2);
const flags = new Set(args.filter(a => a.startsWith('--')));
const pick = args.filter(a => !a.startsWith('--')).map(Number);

const RUNS = path.join(HERE, 'runs');
const runId = fs.readFileSync(path.join(RUNS, 'latest.txt'), 'utf8').trim();
const manifest = JSON.parse(fs.readFileSync(path.join(RUNS, runId, 'manifest.json'), 'utf8'));
const targets = manifest.instances.filter(inst => !pick.length || pick.includes(inst.i));

for (const inst of targets) {
    const changes = {};
    if (flags.has('--viewer')) Object.assign(changes, { render_bot_view: true, viewer_port: 3000 + inst.i });
    if (flags.has('--trace')) changes.trace_file = path.join(inst.botDir ?? inst.dir, 'trace.jsonl');
    const socket = io(`http://localhost:${inst.mindPort}`);
    await new Promise((resolve) => {
        socket.on('connect', () => {
            socket.emit('get-settings', inst.name, (res) => {
                if (!res?.settings) { console.log(`${inst.name}: ${res?.error || 'no settings returned'}`); return resolve(); }
                socket.emit('set-agent-settings', inst.name, { ...res.settings, ...changes });
                console.log(`${inst.name}: ${JSON.stringify(changes)}`);
                setTimeout(resolve, 500);
            });
        });
        setTimeout(resolve, 5000);
    });
    socket.close();
}
process.exit(0);
