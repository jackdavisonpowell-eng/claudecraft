// One survival bot with empty hands in a running world (swarm/world.mjs), told to build itself a home. Tests the whole
// chain: draw, gather, craft, build. Usage: node swarm/homestead.mjs <world> <x> <z> "<what to build>" [--port 55951] [--name settler]
import { spawn, execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), MC = path.join(ROOT, 'mindcraft');
const { io } = createRequire(path.join(MC, 'package.json'))('socket.io-client');
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const [world, x, z, wish] = process.argv.slice(2), BOT = arg('--name', 'settler'), MIND = +arg('--mind', 8151);
const dir = path.join(ROOT, 'swarm/runs', world, BOT === 'settler' ? 'homestead' : BOT), con = c => fs.appendFileSync(path.join(ROOT, 'swarm/runs', world, 'console.txt'), c + '\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(dir, { recursive: true });
const profile = path.join(dir, `${BOT}.json`), resume = process.argv.includes('--resume');
const mem = path.join(MC, 'bots', BOT);
if (fs.existsSync(mem) && !resume) fs.renameSync(mem, `${mem}.${Date.now()}`);
fs.writeFileSync(profile, JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(MC, 'profiles/qwen4.json'), 'utf8')), name: BOT }, null, 4));
const log = path.join(dir, 'bot.log'), out = fs.openSync(log, resume ? 'a' : 'w');
const bot = spawn(path.join(ROOT, 'runtime/node/node.exe'), ['main.js'], { cwd: MC, windowsHide: true, stdio: ['ignore', out, out], env: { ...process.env, MINECRAFT_PORT: String(arg('--port', 55951)), MINDSERVER_PORT: String(MIND),
    PROFILES: JSON.stringify([profile]), SETTINGS_JSON: JSON.stringify({ auto_open_ui: false, only_chat_with: ['admin'], minecraft_version: '1.21.6', base_profile: 'survival', reasoning_budget: 160, trace_file: path.join(dir, 'trace.jsonl'),
        blocked_actions: ['!checkBlueprint', '!checkBlueprintLevel', '!getBlueprint', '!getBlueprintLevel', '!newAction', '!goal'], init_message: 'You just woke up in a new land with nothing. Say hello in one short sentence, then wait.' }) } });
const end = () => { try { execFileSync('taskkill', ['/PID', String(bot.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ } process.exit(0); };
process.on('SIGINT', end); process.on('SIGTERM', end);
const read = () => fs.readFileSync(log, 'utf8'), joined = () => fs.readFileSync(path.join(ROOT, 'swarm/runs', world, 'server.log'), 'utf8').split(`${BOT} joined the game`).length;
const before = joined(), began = read().length; // an older run's "finished" in the same log is not ours
for (let t = 0; t < 90 && joined() === before; t++) await sleep(1000);
const creative = process.argv.includes('--creative');
con(`gamemode ${creative ? 'creative' : 'survival'} ${BOT}`);
if (creative) con(`op ${BOT}`);
if (!resume) { con(`clear ${BOT}`); con(`spreadplayers ${x} ${z} 0 6 false ${BOT}`); }
await sleep(12000);
const t0 = Date.now(), tell = message => socket.emit('send-message', BOT, { from: 'admin', message }), socket = io(`http://localhost:${MIND}`);
await sleep(1500);
if (arg('--say', '')) tell(arg('--say', ''));
else if (!resume) tell(`Build this for yourself here, with materials you gather yourself: ${wish}. Use !designBuilding("home", "${wish}") and when the drawing is done !build("home"), which gathers and builds.`); else tell('Use !build("home") to go on.');
let seen = began, last = Date.now();
while (Date.now() - t0 < 120 * 60000) {
    await sleep(3000);
    if (fs.existsSync(path.join(dir, 'stop'))) { fs.rmSync(path.join(dir, 'stop')); break; }
    const text = read(), fresh = text.slice(seen);
    seen = text.length;
    if (/^(First a|Then a|Better tools|For the building|pass \d|No \w+ here|I see|design try)/m.test(fresh)) last = Date.now();
    const done = fresh.match((arg('--until', '') ? new RegExp(`${arg('--until', '')}[^\\n]*`) : /FINISHED and checked[^\n]*|The crew has finished[^\n]*/));
    if (done) { console.log(`${Math.round((Date.now() - t0) / 60000)} min: ${done[0]}`); break; }
    if (!arg('--say', '') && Date.now() - last > 8 * 60000) { last = Date.now(); tell('Use !build("home") now.'); }
}
end();
