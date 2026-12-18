// Save and stop a run (default: the latest): bots first, then the server through its console.
// Usage: node swarm/stop.mjs [runId]
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { killTree } from './platform.mjs';

const RUNS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'runs');
const runId = process.argv[2] || fs.readFileSync(path.join(RUNS, 'latest.txt'), 'utf8').trim();
const file = path.join(RUNS, runId, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
manifest.stopped = new Date().toISOString(); // so watchdog.mjs doesn't bring the bots back
fs.writeFileSync(file, JSON.stringify(manifest, null, 2));
for (const inst of manifest.instances) { try { killTree(inst.botPid); } catch { /* already gone */ } }
await fetch(`http://127.0.0.1:${manifest.ctrlPort}/stop`, { method: 'POST', headers: { 'x-arena': '1' } });
const host = manifest.instances[0].serverPid;
for (let n = 0; n < 60; n++) {
    await new Promise(r => setTimeout(r, 1000));
    try { process.kill(host, 0); } catch { console.log(`run ${runId} saved and stopped`); process.exit(0); }
}
console.log('server still saving after 60 s, left running');
