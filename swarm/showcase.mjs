// Watch the model build: one peaceful world, one bot, one building order at a time, materials handed over as soon as a
// design is done. Tests design and building, not survival. Separate from swarm runs: own ports, never touches latest.txt.
// Usage: node swarm/showcase.mjs [--resume]   --resume goes back to the newest showcase world and keeps what stands there
// In the run folder: add "name | description" lines to orders.txt at any time, server commands to console.txt; create
// "reload" to restart only the bot, "stop" to save and end.
// Join localhost:55941 with an op account: you become a spectator and the camera moves to every new site.
import { spawn, execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { layout } from '../mindcraft/src/agent/building/build.js';
import { expand } from '../mindcraft/src/agent/building/design.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MC = path.join(ROOT, 'mindcraft');
const need = createRequire(path.join(MC, 'package.json'));
const { io } = need('socket.io-client'), Vec3 = need('vec3');
const PORT = 55941, MIND = 8141, BOT = 'builder';
const ORDERS = [
    ['cottage', 'a cozy cottage for one person, with a bed, a kitchen corner and a small front porch'],
    ['smithy', 'a blacksmith workshop with a main hall and a narrower side wing for storage, stone lower walls and timber above'],
    ['tavern', 'a two storey village tavern with a front porch, tables downstairs and beds upstairs, reached by a ladder'],
    ['library', 'an L shaped library with big windows, bookshelves and a reading corner'],
];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const runId = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const RUNS = path.join(ROOT, 'swarm', 'runs'), resume = process.argv.includes('--resume') && fs.readdirSync(RUNS).filter(f => f.startsWith('showcase-')).sort().at(-1);
const dir = path.join(RUNS, resume || `showcase-${runId}`);
fs.mkdirSync(dir, { recursive: true });
const say = m => { const line = `${new Date().toLocaleTimeString('en-US')} ${m}`; console.log(line); fs.appendFileSync(path.join(dir, 'showcase.log'), line + '\n'); };

// world
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n'); // Jack accepted it for this project
const ops = path.join(ROOT, 'config', 'ops.json');
if (fs.existsSync(ops)) fs.copyFileSync(ops, path.join(dir, 'ops.json'));
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false', 'enforce-secure-profile=false',
    'level-seed=150420178795812', 'difficulty=peaceful', 'gamemode=survival', 'spawn-protection=0', 'view-distance=8', 'simulation-distance=6', 'motd=Qwen builds'].join('\n') + '\n');
const server = spawn(path.join(ROOT, 'runtime/java/bin/java.exe'), ['-Xms512M', '-Xmx2G', '-jar', path.join(ROOT, 'server/server.jar'), 'nogui'], { cwd: dir, windowsHide: true });
const cmd = c => server.stdin.write(c + '\n');
let text = '', site = null;
const humans = new Set();
const camera = who => {
    if (!site) { cmd(`execute at ${BOT} run tp ${who} ~-8 ~7 ~-8 facing ~ ~ ~`); return; }
    const { x, y, z, w, d } = site;
    cmd(`tp ${who} ${x - 7} ${y + 11} ${z + d + 9} facing ${x + w / 2} ${y + 3} ${z + d / 2}`);
};
server.stdout.on('data', chunk => {
    text += chunk;
    fs.appendFileSync(path.join(dir, 'server.log'), chunk);
    for (const m of String(chunk).matchAll(/: (\w+) joined the game/g)) if (m[1] !== BOT) { humans.add(m[1]); setTimeout(() => { cmd(`gamemode spectator ${m[1]}`); cmd('bossbar set b:p players @a'); camera(m[1]); }, 2500); }
    for (const m of String(chunk).matchAll(/: (\w+) left the game/g)) humans.delete(m[1]);
});
while (!text.includes('Done (')) await sleep(500);
for (const c of ['time set 2000', 'gamerule doDaylightCycle false', 'gamerule doWeatherCycle false', 'gamerule keepInventory true', 'gamerule commandBlockOutput false', 'gamerule sendCommandFeedback false',
    'bossbar add b:p "Waiting for Qwen"', 'bossbar set b:p style notched_10', 'bossbar set b:p players @a']) cmd(c);
const bar = (name, v = 0, max = 100) => { cmd(`bossbar set b:p name ${JSON.stringify({ text: name })}`); cmd(`bossbar set b:p max ${Math.max(1, max)}`); cmd(`bossbar set b:p value ${v}`); };

// bot
const mem = path.join(MC, 'bots', BOT);
if (fs.existsSync(mem) && !resume) fs.renameSync(mem, `${mem}.${runId}`);
const profile = path.join(dir, `${BOT}.json`);
fs.writeFileSync(profile, JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(MC, 'profiles', 'qwen4.json'), 'utf8')), name: BOT,
    // chores and wandering off only get in the way here
    modes: { ...JSON.parse(fs.readFileSync(path.join(MC, 'profiles', 'defaults', 'survival.json'), 'utf8')).modes, hunting: false, foraging: false, cooking: false, gear_up: false, night_shelter: false, item_collecting: false, torch_placing: false, elbow_room: false } }, null, 4));
const out = fs.openSync(path.join(dir, 'bot.log'), 'a');
const startBot = () => spawn(path.join(ROOT, 'runtime/node/node.exe'), ['main.js'], { cwd: MC, windowsHide: true, stdio: ['ignore', out, out], env: { ...process.env, MINECRAFT_PORT: String(PORT), MINDSERVER_PORT: String(MIND),
    PROFILES: JSON.stringify([profile]), SETTINGS_JSON: JSON.stringify({ auto_open_ui: false, minecraft_version: '1.21.6', base_profile: 'survival', trace_file: path.join(dir, 'trace.jsonl'), reasoning_budget: 160,
        blocked_actions: ['!checkBlueprint', '!checkBlueprintLevel', '!getBlueprint', '!getBlueprintLevel', '!newAction', '!goal'],
        init_message: 'You are a master builder. Say hello in one short sentence, then wait for your orders.' }) } });
let bot = startBot(), reloaded = false;
const killBot = () => { try { execFileSync('taskkill', ['/PID', String(bot.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* already gone */ } };
const stop = () => { killBot(); cmd('stop'); setTimeout(() => process.exit(0), 5000); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
// a file called "stop" in the run folder ends everything; "reload" restarts only the bot, with whatever code is on disk
setInterval(() => {
    const asked = f => { const p = path.join(dir, f); if (!fs.existsSync(p)) return false; fs.rmSync(p); return true; };
    const lines = path.join(dir, 'console.txt');
    if (fs.existsSync(lines)) { const all = fs.readFileSync(lines, 'utf8'); fs.rmSync(lines); all.split('\n').filter(Boolean).forEach(cmd); }
    if (asked('stop')) stop();
    else if (asked('reload')) { say('bot reloading'); killBot(); setTimeout(() => { bot = startBot(); setTimeout(() => { reloaded = true; }, 20000); }, 2000); }
}, 1000);
while (!text.includes(`${BOT} joined the game`)) await sleep(500);
await sleep(8000);
say(`ready: join localhost:${PORT}`);
const socket = io(`http://localhost:${MIND}`);
const tell = message => socket.emit('send-message', BOT, { from: 'admin', message });
const folder = path.join(MC, 'bots', BOT, 'buildings');
const read = f => { try { return fs.readFileSync(path.join(folder, f), 'utf8'); } catch { return null; } };

function handOver(name, saved) {
    // the wood for "planks", "log"... is fixed here, so the design, the gift and the build agree
    saved.wood = 'oak';
    fs.writeFileSync(path.join(folder, `${name}.json`), JSON.stringify(saved, null, 1));
    const items = {};
    for (const w of layout(saved.design, new Vec3(0, 64, 0), saved.wood)) { const n = w.block === 'bed' ? 'red_bed' : w.block.replace('wall_torch', 'torch'); items[n] = (items[n] || 0) + 1; }
    cmd(`clear ${BOT}`);
    for (const t of ['axe', 'pickaxe', 'shovel']) cmd(`give ${BOT} diamond_${t}`);
    cmd(`give ${BOT} dirt 128`);
    for (const [n, c] of Object.entries(items)) cmd(`give ${BOT} ${n} ${/_bed$|_door$/.test(n) ? c : c + 6}`);
    return Object.values(items).reduce((a, b) => a + b, 0);
}

const list = path.join(dir, 'orders.txt');
if (!resume) fs.writeFileSync(list, ORDERS.map(o => o.join(' | ')).join('\n') + '\n');
const pending = () => (fs.existsSync(list) ? fs.readFileSync(list, 'utf8') : '').split('\n').map(l => l.split('|').map(t => t.trim())).find(([name, brief]) => name && brief && !handled.has(name) && !fs.existsSync(path.join(folder, `${name}.json`)));
const handled = new Set();
for (let n = 0; ; n++) {
    while (!pending()) await sleep(1000);
    const [name, brief] = pending();
    handled.add(name);
    site = null;
    if (n && !resume) { cmd(`spreadplayers ${n * 48} 40 0 14 false ${BOT}`); await sleep(5000); }
    for (const h of humans) camera(h);
    bar(`Qwen is drawing: ${name}`);
    say(`order ${n + 1}: ${name}`);
    const t0 = Date.now();
    let saved = null, given = false, last = '', nudged = Date.now(), result = 'timed out', seen = fs.statSync(path.join(dir, 'bot.log')).size;
    tell(`New order: ${brief}. Use !designBuilding("${name}", "${brief}"). All materials will then be put in your inventory, so do not gather anything.`);
    while (Date.now() - t0 < 25 * 60000) {
        await sleep(1500);
        if (!given) {
            const raw = read(`${name}.json`);
            if (raw) {
                try { saved = JSON.parse(raw); } catch { continue; }
                const total = handOver(name, saved);
                given = true;
                reloaded = false;
                nudged = Date.now();
                say(`designed "${saved.design.title}" in ${Math.round((Date.now() - t0) / 1000)}s, ${total} items handed over`);
                bar(`${saved.design.title}: getting started`, 0, total);
                await sleep(4000);
                tell(`Your materials for ${name} are in your inventory. Use !build("${name}") now.`);
            } else if (Date.now() - nudged > 6 * 60000) { nudged = Date.now(); say('no design yet, asking again'); tell(`Use !designBuilding("${name}", "${brief}") again. Keep it simpler.`); }
            continue;
        }
        const now = JSON.parse(read(`${name}.json`) || '{}');
        if (now.origin && !site) {
            const { width, depth } = expand(now.design);
            site = { x: now.origin[0], y: now.origin[1], z: now.origin[2], w: width, d: depth };
            for (const h of humans) camera(h);
            say(`building at ${now.origin.join(', ')}`);
        }
        const [who, done, total, step] = (read('progress.txt') || '').split('|');
        if (done !== last) { last = done; nudged = Date.now(); }
        if (reloaded || Date.now() - nudged > 4 * 60000) { reloaded = false; nudged = Date.now(); say('build went quiet, sending it back'); tell(`Use !build("${name}") now to finish the ${name}.`); }
        if (who === name) { bar(`${saved.design.title}: ${step === 'clearing' ? `clearing the site, ${done} of ${total}` : `${done} of ${total} blocks`}`, done, total); }
        const log = fs.readFileSync(path.join(dir, 'bot.log'), 'utf8').slice(seen);
        const end = [...log.matchAll(/(NOT FINISHED|FINISHED and checked)[^\n]*/g)].at(-1);
        if (end?.[1] === 'FINISHED and checked') { result = end[0]; break; }
        if (end && Date.now() - nudged > 60000) { nudged = Date.now(); result = end[0]; seen = fs.statSync(path.join(dir, 'bot.log')).size; say(end[0]); tell(`Use !build("${name}") again to finish it.`); }
        else if (!site && Date.now() - nudged > 90000) { nudged = Date.now(); say('build not started, asking again'); tell(`Use !build("${name}") now.`); }
    }
    say(`${name}: ${result} (${Math.round((Date.now() - t0) / 1000)}s in all)`);
    bar(`${saved?.design.title || name}: ${result.startsWith('FINISHED') ? 'done' : 'not finished'}`, 100, 100);
    await sleep(25000); // time to look at it
    if (!pending()) bar('Waiting for the next order', 100, 100);
}
