// Save and restart the latest run's server, optionally changing server.properties, then bring the bots back.
// Usage: node swarm/restart-server.mjs [key=value ...]
import { execFileSync, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { NODE, killTree } from './platform.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const runId = fs.readFileSync(path.join(HERE, 'runs', 'latest.txt'), 'utf8').trim();
const file = path.join(HERE, 'runs', runId, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const touch = () => fs.writeFileSync(file, JSON.stringify(manifest, null, 2)); // the watchdog leaves a run alone for 60 s after this
const main = manifest.instances[0], dir = main.dir, log = path.join(dir, 'server.log');
touch();
fs.appendFileSync(path.join(path.dirname(file), 'restarts.jsonl'), JSON.stringify({ t: Date.now(), names: manifest.instances.map(i => i.name), why: 'planned server restart' }) + '\n');
for (const inst of manifest.instances) { try { killTree(inst.botPid); } catch { /* already gone */ } }
await fetch(`http://127.0.0.1:${manifest.ctrlPort}/stop`, { method: 'POST', headers: { 'x-arena': '1' } });
for (let n = 0; ; n++) {
    await sleep(1000);
    try { process.kill(main.serverPid, 0); } catch { break; }
    if (n > 90) { console.log('server did not stop, giving up'); process.exit(1); }
}
const props = path.join(dir, 'server.properties');
let text = fs.readFileSync(props, 'utf8');
for (const kv of process.argv.slice(2)) {
    const key = kv.split('=')[0], re = new RegExp(`^${key}=.*$`, 'm');
    text = re.test(text) ? text.replace(re, kv) : text + kv + '\n';
}
fs.writeFileSync(props, text);
const from = fs.statSync(log).size, out = fs.openSync(path.join(dir, 'host.log'), 'a');
const child = spawn(NODE, [path.join(HERE, 'host.mjs'), dir, String(manifest.ctrlPort), path.join(ROOT, 'server', 'server.jar'), '-Xms2G', '-Xmx4G'],
    { cwd: dir, detached: true, windowsHide: true, stdio: ['ignore', out, out] });
child.unref();
main.serverPid = child.pid;
touch();
for (let n = 0; n < 90 && !fs.readFileSync(log).subarray(from).includes('Done ('); n++) await sleep(1000);
console.log('server up, pid', child.pid);
execFileSync(NODE, [path.join(HERE, 'restart-bots.mjs')], { stdio: 'inherit', windowsHide: true });
