// Proves the farm in a real world: crops grow, one button press harvests everything into the chest, a second press turns the water off.
// Usage: runtime/node/node.exe tests/machine_farm_test.mjs   (starts and closes its own world "m_farm" on port 55972)
// World needs: swarm/world.mjs sets randomTickSpeed 0 (no growth), so this test sets `gamerule randomTickSpeed 100` for the growth check
// and back to 0 before the harvest. Mob griefing / peaceful do not matter. Chunks are forceloaded so the machine ticks.
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { farm } from '../mindcraft/src/agent/building/machines/farm.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const need = createRequire(path.join(ROOT, 'mindcraft', 'package.json')), mineflayer = need('mineflayer'), { Vec3 } = need('vec3');
const NAME = 'm_farm', PORT = process.env.MPORT || '55972', run = path.join(ROOT, 'swarm', 'runs', NAME);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const logf = path.join(run, 'server.log');
const world = spawn(path.join(ROOT, 'runtime/node/node.exe'), [path.join(ROOT, 'swarm/world.mjs'), NAME, '--port', PORT], { cwd: ROOT, stdio: 'ignore' });
let fails = 0, bot = null;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const readLog = () => (fs.existsSync(logf) ? fs.readFileSync(logf, 'utf8') : '');
async function send(...lines) {
    const con = path.join(run, 'console.txt');
    while (fs.existsSync(con)) await sleep(100);
    const tmp = path.join(run, `tmp${Date.now()}.txt`);
    fs.writeFileSync(tmp, lines.join('\n') + '\n'); fs.renameSync(tmp, con);
    while (fs.existsSync(con)) await sleep(100);
}
async function get(x, y, z, p = 'Items') {
    const before = readLog().length, tag = `${x}, ${y}, ${z} has the following block data: `;
    await send(`data get block ${x} ${y} ${z} ${p}`);
    for (let i = 0; i < 100; i++) { const t = readLog().slice(before), k = t.indexOf(tag); if (k >= 0) return t.slice(k + tag.length).split('\n')[0]; await sleep(100); }
    return '';
}
const items = s => { const o = {}; for (const m of s.matchAll(/\{[^{}]*\}/g)) { const c = m[0].match(/count: (\d+)/), i = m[0].match(/id: "minecraft:(\w+)"/); if (c && i) o[i[1]] = (o[i[1]] || 0) + Number(c[1]); } return o; };
async function sprint(ticks) { const before = readLog().length; await send(`tick sprint ${ticks}`); for (let i = 0; i < 600; i++) { if (readLog().slice(before).includes('Sprint completed')) return; await sleep(200); } throw new Error('sprint timed out'); }
// how many of these cells match a block test: run `execute if block` for each and count "Test passed"
async function count(cells, test) {
    const before = readLog().length;
    await send(...cells.map(c => `execute if block ${c} ${test}`));
    await sleep(800);
    return (readLog().slice(before).match(/Test passed/g) || []).length;
}
async function place(m, X, Y, Z) {
    const cmds = m.cells.map(c => `setblock ${X + c.x} ${Y + c.y} ${Z + c.z} ${c.state}${c.data || ''}`);
    for (let i = 0; i < cmds.length; i += 400) await send(...cmds.slice(i, i + 400));
}
try {
    for (let i = 0; i < 200 && !fs.existsSync(path.join(run, 'up')); i++) await sleep(500);
    if (!fs.existsSync(path.join(run, 'up'))) throw new Error('world never came up');
    const X = 200, Y = 150, Z = 200, m = farm({ crop: 'wheat' }), [w, h, d] = m.size;
    const crops = m.cells.filter(c => c.y === 1 && c.state.includes('wheat')).map(c => `${X + c.x} ${Y + c.y} ${Z + c.z}`);
    console.log(`farm ${w}x${h}x${d}, ${m.cells.length} blocks, ${crops.length} wheat plants`);
    await send(`forceload add ${X - 16} ${Z - 16} ${X + 32} ${Z + 32}`); await sleep(4000);
    await send(`fill ${X - 2} ${Y - 1} ${Z - 2} ${X + w + 2} ${Y + 6} ${Z + d + 2} air`, 'time set 2500', 'gamerule doDaylightCycle false');
    await sleep(500); await send(`kill @e[type=item,x=${X - 2},y=${Y - 3},z=${Z - 2},dx=${w + 4},dy=12,dz=${d + 4}]`);
    await place(m, X, Y, Z); await sleep(1500);
    // 1: growth (random ticks on)
    await send('gamerule randomTickSpeed 200'); await sprint(4000); await send('gamerule randomTickSpeed 0');
    const grown = crops.length - await count(crops, 'minecraft:wheat[age=0]');
    check(grown >= crops.length * 0.8, `growth: ${grown} of ${crops.length} wheat plants grew in 4000 ticks at randomTickSpeed 200`);
    const wet = await count(m.cells.filter(c => c.state.startsWith('minecraft:farmland')).map(c => `${X + c.x} ${Y + c.y} ${Z + c.z}`), 'minecraft:farmland[moisture=7]');
    check(wet === crops.length, `all ${crops.length} farmland blocks wet (${wet})`);
    // 2: ripen everything, a real player (bot) presses the button
    await send(...crops.map(c => `setblock ${c} minecraft:wheat[age=7]`));
    bot = mineflayer.createBot({ host: '127.0.0.1', port: Number(PORT), username: 'farmer', version: '1.21.6', auth: 'offline' });
    await new Promise(r => bot.once('spawn', r)); bot.physicsEnabled = false;
    await send(`tp farmer ${X + 11.5} ${Y + 1} ${Z + 2.5}`); await sleep(4000);
    const press = async () => { const b = bot.blockAt(new Vec3(X + m.ports.in[0], Y + m.ports.in[1], Z + m.ports.in[2])); if (!b || !b.name.includes('button')) throw new Error(`no button there: ${b && b.name}`); await bot.activateBlock(b); };
    await press();
    await sprint(100);
    console.log('dust left after press 1:', await count([2, 3, 4, 5, 6, 7, 8].map(x => `${X + x} ${Y + 2} ${Z + 1}`), 'minecraft:redstone_wire'), 'of 7');
    const water = await count([`${X + 2} ${Y + 1} ${Z + 2}`, `${X + 5} ${Y + 1} ${Z + 2}`, `${X + 8} ${Y + 1} ${Z + 2}`], 'minecraft:water');
    check(water === 3, `button press: water sources at the 3 inlets (${water} of 3)`);
    console.log('dispenser after press 1:', await get(X + 5, Y + 1, Z + 1));
    await sprint(1500);
    const out = items(await get(X + m.ports.out[0], Y + m.ports.out[1], Z + m.ports.out[2]));
    console.log('food chest after the harvest:', JSON.stringify(out));
    check((out.wheat || 0) === crops.length, `harvest: ${crops.length} ripe wheat plants, ${out.wheat || 0} wheat in the chest (+${out.wheat_seeds || 0} seeds)`);
    const left = await count(crops, 'minecraft:wheat');
    check(left === 0, `no plant left standing (${left})`);
    // 3: second press takes the water away; leftover items on the ground
    await press(); await sprint(1500);
    for (const x of [2, 5, 8]) console.log(`dispenser ${x} after press 2:`, await get(X + x, Y + 1, Z + 1), 'inlet water:', await count([`${X + x} ${Y + 1} ${Z + 2}`], 'minecraft:water[level=0]'));
    const water2 = await count([`${X + 2} ${Y + 1} ${Z + 2}`, `${X + 5} ${Y + 1} ${Z + 2}`, `${X + 8} ${Y + 1} ${Z + 2}`, `${X + 4} ${Y + 1} ${Z + 5}`, `${X + 3} ${Y + 1} ${Z + 7}`], 'minecraft:water');
    check(water2 === 0, `second press: water gone from inlets and field (${water2} water cells left of 5 checked)`);
    { const b = readLog().length; await send(`data get entity @e[type=item,x=${X},y=${Y - 1},z=${Z},dx=${w},dy=5,dz=${d},limit=1] Pos`); await sleep(500); console.log('a lying item:', (readLog().slice(b).match(/has the following entity data: .*/) || ['none'])[0]); }
    const before = readLog().length;
    await send(`kill @e[type=item,x=${X},y=${Y - 1},z=${Z},dx=${w},dy=5,dz=${d}]`); await sleep(800);
    console.log('items still lying around:', (readLog().slice(before).match(/Killed.*|No entity.*/) || ['?'])[0]);
    const wet2 = await count(m.cells.filter(c => c.state.startsWith('minecraft:farmland')).map(c => `${X + c.x} ${Y + c.y} ${Z + c.z}`), 'minecraft:farmland[moisture=7]');
    check(wet2 === crops.length, `farmland still wet with the water off (${wet2} of ${crops.length}), replanting works`);
} catch (e) { console.log('ERROR', e.message); fails++; }
finally { try { bot && bot.end(); } catch { /* gone */ } fs.writeFileSync(path.join(run, 'stop'), ''); await sleep(6000); try { world.kill(); } catch { /* closed */ } }
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
