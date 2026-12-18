// Build saved designs in a throwaway world with all materials in hand, and report how much of the drawing really got built.
// Usage: node tests/build_test.mjs cabin smith   (names from tools/designs)
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { parseDesign, expand } from '../mindcraft/src/agent/building/design.js';
import { buildDesign, layout, missingItems, pickSite } from '../mindcraft/src/agent/building/build.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const need = createRequire(path.join(ROOT, 'mindcraft', 'package.json'));
const mineflayer = need('mineflayer'), { pathfinder } = need('mineflayer-pathfinder'), tool = need('mineflayer-tool').plugin;
const dir = path.join(ROOT, 'testserver', 'build'), PORT = 55932;
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false', 'enforce-secure-profile=false',
    'level-seed=150420178795812', 'difficulty=peaceful', 'spawn-protection=0', 'view-distance=6', 'simulation-distance=6', 'max-tick-time=-1'].join('\n') + '\n');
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
for (const [n, name] of process.argv.slice(2).entries()) {
    const design = parseDesign(fs.readFileSync(path.join(ROOT, 'tools', 'designs', `${name}.txt`), 'utf8'));
    const { width, depth } = expand(design);
    cmd('clear mason');
    cmd(`spreadplayers ${n * 90} 60 0 20 false mason`);
    await sleep(6000);
    for (const t of ['axe', 'pickaxe', 'shovel']) cmd(`give mason iron_${t}`);
    cmd('give mason dirt 64'); cmd('give mason bread 16');
    const origin = pickSite(bot, width, depth);
    if (!origin) { console.log(`${name}: no site`); continue; }
    const plan = layout(design, origin, 'oak');
    await sleep(1000);
    for (const [item, c] of Object.entries(missingItems(bot, plan))) cmd(`give mason ${item === 'bed' ? 'red_bed' : item} ${c + (/bed|door/.test(item) ? 0 : 4)}`);
    await sleep(2000);
    const t0 = Date.now();
    const limit = setTimeout(() => { bot.interrupt_code = true; }, 13 * 60000);
    const r = await buildDesign(bot, design, origin, { wood: 'oak', log: m => console.log('  ', m) });
    clearTimeout(limit);
    bot.interrupt_code = false;
    console.log(`${name}: ${r.done}/${r.total} blocks (${Math.round(r.done / r.total * 100)}%) in ${Math.round((Date.now() - t0) / 1000)}s at ${origin}`, JSON.stringify({ missing: r.missing, why: r.why, stopped: r.stopped }));
    const turned = plan.filter(w => w.facing && /stairs$|_door$/.test(w.block)).filter(w => { const b = bot.blockAt(w.pos); return b?.name === w.block && b.getProperties().facing !== w.facing; });
    console.log(`  facing the wrong way: ${turned.length} of ${plan.filter(w => w.facing && /stairs$|_door$/.test(w.block)).length} stairs and doors`, turned.slice(0, 3).map(w => `${w.block} ${w.facing} is ${bot.blockAt(w.pos).getProperties().facing}`).join('; '));
    // what is really standing there, for render.py
    const cells = [];
    for (let y = 0; y < 18; y++) for (let x = -2; x < width + 2; x++) for (let z = -2; z < depth + 2; z++) {
        const b = bot.blockAt(origin.offset(x, y, z));
        if (b && !/^(cave_|void_)?air$|grass$|fern|flower|litter|leaves/.test(b.name)) { const p = b.getProperties(); cells.push({ x: x + 2, y, z: z + 2, block: b.name, facing: p.facing, half: p.half === 'top' || p.type === 'top' ? 'top' : undefined }); }
    }
    fs.writeFileSync(path.join(ROOT, 'tools', 'designs', `${name}.built.json`), JSON.stringify({ title: `BUILT ${design.title}`, problems: [], cells }));
}
bot.quit();
cmd('stop');
await sleep(4000);
process.exit(0);
