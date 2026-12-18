// How big he thinks, and a landmark built load by load: 300 blocks in the bag at a time, in a throwaway world. No model.
// Usage: node tests/loads_test.mjs [keep] [--at x y z]   (a name from tools/designs)
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { parseDesign, expand } from '../mindcraft/src/agent/building/design.js';
import { buildDesign, layout, missingItems, nextPart, pickSite } from '../mindcraft/src/agent/building/build.js';

import { rewood } from '../mindcraft/src/agent/building/gather.js';
import { STAGES, stageOf } from '../mindcraft/src/agent/building/stages.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const need = createRequire(path.join(ROOT, 'mindcraft', 'package.json'));
const mineflayer = need('mineflayer'), { pathfinder } = need('mineflayer-pathfinder'), tool = need('mineflayer-tool').plugin;
const dir = path.join(ROOT, 'testserver', 'loads'), PORT = 55933;
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false', 'enforce-secure-profile=false',
    'level-seed=150420178795812', 'difficulty=peaceful', 'spawn-protection=0', 'view-distance=6', 'simulation-distance=6', 'max-tick-time=-1'].join('\n') + '\n');
let bad = 0;
const check = (ok, name, more = '') => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${more}`); };
const sown = { sown: 44 };
check(stageOf({ done: 0 }) === 1 && stageOf({ done: 5 }) === 1, 'no field yet: small things only');
check(stageOf({ done: 2, field: sown }) === 1 && stageOf({ done: 3, field: sown }) === 2, 'three buildings and a field: bigger');
check(stageOf({ done: 7, field: sown, ready: false }) === 2, 'no landmark without iron on');
check(stageOf({ done: 7, field: sown, ready: true }) === 3 && stageOf({ done: 4, field: sown, ready: true }) === 2, 'armed and settled: landmarks');
const drawn = { columns: { A: [{ block: 'oak_planks' }, { block: 'stripped_oak_log' }, { block: 'dark_oak_planks' }, { block: 'cobblestone' }] }, roof: { stairs: 'oak_stairs' } };
check(JSON.stringify(rewood(drawn, 'oak', 'birch')) === JSON.stringify({ columns: { A: [{ block: 'birch_planks' }, { block: 'stripped_birch_log' }, { block: 'dark_oak_planks' }, { block: 'cobblestone' }] }, roof: { stairs: 'birch_stairs' } }), 'the same drawing in another wood');
check(STAGES[1].enough < STAGES[2].enough && STAGES[2].enough < STAGES[3].enough, 'the limit grows');
const server = spawn(path.join(ROOT, 'runtime/java/bin/java.exe'), ['-Xmx1G', '-jar', path.join(ROOT, 'server/server.jar'), 'nogui'], { cwd: dir, windowsHide: true });
let log = '';
server.stdout.on('data', d => { log += d; });
const cmd = c => server.stdin.write(c + '\n');
while (!log.includes('Done (')) await sleep(500);
const bot = mineflayer.createBot({ host: '127.0.0.1', port: PORT, username: 'mason', auth: 'offline', version: '1.21.6' });
bot.loadPlugin(pathfinder);
bot.loadPlugin(tool);
bot.on('error', e => console.log('bot error', e.message));
await new Promise(r => bot.once('spawn', r));
cmd('time set 1000'); cmd('gamerule doDaylightCycle false'); cmd('gamerule keepInventory true');
await sleep(3000);
const name = process.argv[2] || 'keep', design = parseDesign(fs.readFileSync(path.join(ROOT, 'tools', 'designs', `${name}.txt`), 'utf8')), { width, depth } = expand(design);
const at = process.argv.includes('--at') && process.argv.slice(process.argv.indexOf('--at') + 1).map(Number); // go on at a site of an earlier run: --at x y z
if (at) cmd(`tp mason ${at[0] - 4} ${at[1] + 2} ${at[2] - 4}`); else cmd('spreadplayers 0 60 0 20 false mason');
await sleep(6000);
for (const t of ['axe', 'pickaxe', 'shovel']) cmd(`give mason iron_${t}`);
cmd('give mason dirt 64'); cmd('give mason bread 32');
const origin = at ? bot.entity.position.floored().offset(0, 0, 0).set(...at) : pickSite(bot, width, depth, 48);
check(!!origin, 'a site for it', String(origin));
const shares = [];
let stalls = 0;
for (let load = 1; origin && load <= 9; load++) {
    const part = nextPart(bot, layout(design, origin, 'oak'), 300), need = missingItems(bot, part);
    for (const [item, c] of Object.entries(need)) cmd(`give mason ${item === 'bed' ? 'red_bed' : item} ${c}`);
    await sleep(2000);
    const slots = 36 - bot.inventory.emptySlotCount(), t0 = Date.now();
    const limit = setTimeout(() => { bot.interrupt_code = true; }, 20 * 60000);
    const r = await buildDesign(bot, design, origin, { wood: 'oak', log: m => { if (/pass|failed|slow/.test(m)) console.log(`   ${m}`); } });
    clearTimeout(limit); bot.interrupt_code = false;
    shares.push(r.done / r.total);
    console.log(`load ${load}: ${part.length} blocks, ${slots} slots full, ${r.done}/${r.total} (${Math.round(r.done / r.total * 100)}%) in ${Math.round((Date.now() - t0) / 1000)}s`, JSON.stringify(r.missing).slice(0, 200));
    const dirt = bot.inventory.items().filter(i => i.name === 'dirt').reduce((n, i) => n + i.count, 0);
    if (r.done === r.total) break;
    if (load > 1 && shares.at(-1) - shares.at(-2) < 0.005 || r.done / r.total > 0.9) {
        const left = layout(design, origin, 'oak').filter(w => bot.blockAt(w.pos)?.name !== w.block), by = {};
        for (const w of left) { const k = `${w.block} y+${w.pos.y - origin.y}`; by[k] = (by[k] || 0) + 1; }
        console.log(`  stalled with ${dirt} dirt in hand, at ${bot.entity.position.floored()}: why ${JSON.stringify(r.why)}, left ${JSON.stringify(by)}`);
        if (stalls++) break;
        cmd('give mason dirt 192');
    }
}
check(shares.at(-1) > 0.98, 'it stands', `${Math.round((shares.at(-1) || 0) * 1000) / 10}% after ${shares.length} loads`);
if (!at) check(shares.slice(0, 3).every((s, i) => s - (shares[i - 1] || 0) > 0.03), 'every load shows, so he does not give up', shares.map(s => s.toFixed(2)).join(' '));
bot.quit();
cmd('stop');
await sleep(4000);
console.log(bad ? `${bad} not as expected` : 'all as expected');
process.exit(bad ? 1 : 0);
