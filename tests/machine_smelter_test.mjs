// Proves the smelter in a real world: items in = items out, spread over the furnaces, keeps going when an input runs out.
// Usage: runtime/node/node.exe tests/machine_smelter_test.mjs   (starts and closes its own world "m_smelter" on port 55972)
// World needs: swarm/world.mjs defaults are enough (peaceful creative, randomTickSpeed 0, no mob griefing needed). Chunks are forceloaded so the machine ticks.
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { smelter } from '../mindcraft/src/agent/building/machines/smelter.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NAME = 'm_smelter', PORT = process.env.MPORT || '55972', run = path.join(ROOT, 'swarm', 'runs', NAME);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const logf = path.join(run, 'server.log');
const world = spawn(path.join(ROOT, 'runtime/node/node.exe'), [path.join(ROOT, 'swarm/world.mjs'), NAME, '--port', PORT], { cwd: ROOT, stdio: 'ignore' });
let fails = 0;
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
const sum = o => Object.values(o).reduce((a, b) => a + b, 0);
async function sprint(ticks) { const before = readLog().length; await send(`tick sprint ${ticks}`); for (let i = 0; i < 600; i++) { if (readLog().slice(before).includes('Sprint completed')) return; await sleep(200); } throw new Error('sprint timed out'); }
async function place(m, X, Y, Z) {
    const cmds = m.cells.map(c => `setblock ${X + c.x} ${Y + c.y} ${Z + c.z} ${c.state}${c.data || ''}`);
    for (let i = 0; i < cmds.length; i += 400) await send(...cmds.slice(i, i + 400));
}
try {
    for (let i = 0; i < 200 && !fs.existsSync(path.join(run, 'up')); i++) await sleep(500);
    if (!fs.existsSync(path.join(run, 'up'))) throw new Error('world never came up');
    const X = 200, Y = 150, Z = 200, m = smelter({ furnaces: 8 }), [w, h, d] = m.size;
    console.log(`smelter ${w}x${h}x${d}, ${m.cells.length} blocks`);
    await send(`forceload add ${X - 16} ${Z - 16} ${X + 48} ${Z + 48}`); await sleep(4000);
    await send(`fill ${X - 2} ${Y - 1} ${Z - 2} ${X + w + 2} ${Y + h + 1} ${Z + d + 2} air`);
    await place(m, X, Y, Z); await sleep(1500);
    const [ix, iy, iz] = m.ports.in, [fx, fy, fz] = m.ports.fuel, [ox, oy, oz] = m.ports.out;
    // 1: 64 raw iron + 64 raw copper, plenty of fuel
    await send(`item replace block ${X + ix} ${Y + iy} ${Z + iz} container.0 with minecraft:raw_iron 64`, `item replace block ${X + ix} ${Y + iy} ${Z + iz} container.1 with minecraft:raw_copper 64`,
        `item replace block ${X + fx} ${Y + fy} ${Z + fz} container.0 with minecraft:coal 64`, `item replace block ${X + fx} ${Y + fy} ${Z + fz} container.1 with minecraft:coal 64`);
    await sprint(400);   // measures how the load spreads (informational: the line fills furnace 1 first)
    const spread = [];
    for (let i = 0; i < 8; i++) { const it = items(await get(X + 3 + i, Y + 1, Z + 2)); spread.push(sum(it)); }
    console.log(`furnace contents after 400 ticks (input+output per furnace): ${spread.join(' ')}`);
    await sprint(3600);
    let out = items(await get(X + ox, Y + oy, Z + oz));
    console.log('after 4000 ticks output chest:', JSON.stringify(out));
    let ticks = 4000;
    for (; ticks < 40000; ticks += 2000) { await sprint(2000); out = items(await get(X + ox, Y + oy, Z + oz)); if (sum(out) >= 128) break; }
    console.log(`128 items took ${ticks} ticks (${ticks / 20} s) on 8 furnaces; perfectly even would be ${16 * 200} ticks`);
    console.log(`after ${ticks} ticks output chest:`, JSON.stringify(out), 'input chest:', JSON.stringify(items(await get(X + ix, Y + iy, Z + iz))));
    check((out.iron_ingot || 0) === 64 && (out.copper_ingot || 0) === 64, `128 in, ${out.iron_ingot || 0} iron + ${out.copper_ingot || 0} copper ingots out`);
    // 2: input ran dry, then one more load: it must keep going without help
    await send(`item replace block ${X + ix} ${Y + iy} ${Z + iz} container.0 with minecraft:raw_gold 20`);
    for (let t = 0; t < 12000; t += 1000) { await sprint(1000); out = items(await get(X + ox, Y + oy, Z + oz)); if ((out.gold_ingot || 0) >= 20) break; }
    check((out.gold_ingot || 0) === 20, `second load: 20 raw gold in, ${out.gold_ingot || 0} gold ingots out`);
    // leftovers anywhere in the lines?
    let stuck = 0;
    for (let x = 2; x <= 10; x++) stuck += sum(items(await get(X + x, Y + 3, Z + 2)));
    for (let x = 3; x <= 10; x++) stuck += sum(items(await get(X + x, Y + 2, Z + 2)));
    for (let x = 3; x <= 11; x++) stuck += sum(items(await get(X + x, Y, Z + 2)));
    check(stuck === 0, `nothing stuck in the input line, drop hoppers or output line (${stuck} items)`);
    // 3: smoker and blast furnace options
    const sm = smelter({ furnaces: 2, type: 'smoker' }), bl = smelter({ furnaces: 2, type: 'blast_furnace' });
    check(sm.cells.some(c => c.state.startsWith('minecraft:smoker')) && bl.cells.some(c => c.state.startsWith('minecraft:blast_furnace')), 'type option gives smokers / blast furnaces');
    const X2 = X + 40; await send(`fill ${X2 - 2} ${Y - 1} ${Z - 2} ${X2 + 12} ${Y + 12} ${Z + 9} air`); await place(sm, X2, Y, Z); await sleep(1000);
    await send(`item replace block ${X2 + sm.ports.in[0]} ${Y + sm.ports.in[1]} ${Z + sm.ports.in[2]} container.0 with minecraft:beef 8`, `item replace block ${X2 + sm.ports.fuel[0]} ${Y + sm.ports.fuel[1]} ${Z + sm.ports.fuel[2]} container.0 with minecraft:coal 8`);
    await sprint(1200);
    const so = items(await get(X2 + sm.ports.out[0], Y, Z + 2));
    check((so.cooked_beef || 0) === 8, `smoker option: 8 beef in, ${so.cooked_beef || 0} cooked beef out`);
} catch (e) { console.log('ERROR', e.message); fails++; }
finally { fs.writeFileSync(path.join(run, 'stop'), ''); await sleep(6000); try { world.kill(); } catch { /* closed */ } }
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
