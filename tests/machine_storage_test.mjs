// Storage center, proven in a real world: everything dropped into the input must land in its own chest.
// Usage: node tests/machine_storage_test.mjs [--reuse]   (starts its own world "m_storage" on port 55971, closes it at the end)
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { storage } from '../mindcraft/src/agent/building/machines/storage.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = path.join(ROOT, 'swarm/runs/m_storage'), consoleFile = path.join(run, 'console.txt'), logFile = path.join(run, 'server.log');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const reuse = process.argv.includes('--reuse');
let child = null, fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

async function send(cmds) {
    while (fs.existsSync(consoleFile)) await sleep(100);
    const tmp = path.join(run, 'tmp-cmds.txt');
    fs.writeFileSync(tmp, cmds.join('\n') + '\n');
    fs.renameSync(tmp, consoleFile);
}
const logLen = () => (fs.existsSync(logFile) ? fs.statSync(logFile).size : 0);
const logFrom = o => fs.readFileSync(logFile).subarray(o).toString('utf8');
// run commands, wait until the server has done them all (a trailing `list` tells us), return the log text
async function exec(cmds, wait = 60000) {
    const o = logLen();
    await send([...cmds, 'list']);
    const t0 = Date.now();
    while (Date.now() - t0 < wait) { const t = logFrom(o); if (t.includes('players online')) return t; await sleep(200); }
    throw new Error('server did not answer');
}
async function sprint(ticks) {
    const o = logLen();
    await send([`tick sprint ${ticks}`]);
    const t0 = Date.now();
    while (Date.now() - t0 < 300000) { if (/sprint/i.test(logFrom(o)) && /(complet|finish|done)/i.test(logFrom(o))) break; await sleep(300); }
    await sleep(500);
}

// ---- world
if (!reuse || !fs.existsSync(path.join(run, 'up'))) {
    fs.rmSync(path.join(run, 'up'), { force: true });
    const node = fs.existsSync(path.join(ROOT, 'runtime/node/node.exe')) ? path.join(ROOT, 'runtime/node/node.exe') : process.execPath;
    child = spawn(node, [path.join(ROOT, 'swarm/world.mjs'), 'm_storage', '--port', '55971'], { cwd: ROOT, stdio: 'ignore', windowsHide: true });
    for (let i = 0; i < 400 && !fs.existsSync(path.join(run, 'up')); i++) await sleep(500);
    if (!fs.existsSync(path.join(run, 'up'))) { console.log('world did not come up'); process.exit(1); }
}
const stopWorld = async () => {
    if (reuse) return;
    fs.writeFileSync(path.join(run, 'stop'), '');
    for (let i = 0; i < 60 && fs.existsSync(path.join(run, 'up')); i++) await sleep(500);
};

try {
    const M = storage({ items: ['cobblestone', 'stone', 'dirt', 'sand', 'oak_log', 'coal', 'diamond', 'wheat', 'bone', 'redstone', 'gunpowder', 'apple', 'diamond_sword'], perRow: 4 });
    const O = [100, 150, 100]; // where machine x0,y0,z0 goes
    const abs = p => [O[0] + p[0], O[1] + p[1], O[2] + p[2]];
    const A = p => abs(p).join(' ');
    console.log(`machine: ${M.size.join('x')} blocks, ${M.cells.length} cells, ${M.meta.items.length} chests in ${M.meta.rows} rows, skipped ${M.meta.skipped}`);

    await exec([`forceload add ${O[0] - 2} ${O[2] - 2} ${O[0] + M.size[0] + 2} ${O[2] + M.size[2] + 2}`]);
    await sleep(3000);
    // clear the air and build
    const clear = [];
    for (let y = O[1] - 1; y <= O[1] + 11; y++) clear.push(`fill ${O[0] - 1} ${y} ${O[2] - 1} ${O[0] + M.size[0]} ${y} ${O[2] + M.size[2]} air`);
    await exec(clear);
    await exec(['kill @e[type=item]']);
    const t0 = Date.now();
    for (let i = 0; i < M.cells.length; i += 1500) {
        await exec(M.cells.slice(i, i + 1500).map(c => `setblock ${O[0] + c.x} ${O[1] + c.y} ${O[2] + c.z} ${c.state}${c.data || ''}`), 120000);
    }
    await exec(M.entities.map(e => `summon ${e.summon} ${O[0] + e.x} ${O[1] + e.y} ${O[2] + e.z} ${e.data}`));
    await sleep(500);
    await exec(['kill @e[type=item]']);
    console.log(`built in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    await sprint(100);

    // reading chests
    const parseItems = s => { const m = {}; for (const o of s.split(/\},\s*\{/)) { const id = /id:\s*"minecraft:([a-z_]+)"/.exec(o), c = /count:\s*(\d+)/.exec(o); if (id && c) m[id[1]] = (m[id[1]] || 0) + +c[1]; } return m; };
    async function read(points) {
        const t = await exec(points.map(p => `data get block ${A(p)} Items`));
        const res = new Map();
        for (const p of points) {
            const a = abs(p), re = new RegExp(`${a[0]}, ${a[1]}, ${a[2]} has the following block data: (\\[.*\\])`);
            const mm = re.exec(t);
            res.set(p.join(','), mm ? parseItems(mm[1]) : {});
        }
        return res;
    }
    const add = (a, b) => { for (const [k, v] of Object.entries(b)) a[k] = (a[k] || 0) + v; return a; };
    const total = maps => maps.reduce(add, {});
    const chestOf = Object.fromEntries(M.meta.chests.map(c => [c.item, c]));
    // every place items can be: chests, filter/drain hoppers, overflow, inputs
    async function snapshot() {
        const below = c => [c.drain[0], c.drain[1] - 1, c.drain[2]];
        const pts = [...M.meta.chests.flatMap(c => [c.chest, c.filter, c.drain, below(c)]), ...M.meta.overflow, ...M.meta.inputs];
        const r = await read(pts);
        const snap = { K: {}, S: {}, D: {}, O: {}, I: {} };
        for (const c of M.meta.chests) { snap.K[c.item] = r.get(c.chest.join(',')); snap.S[c.item] = r.get(c.filter.join(',')); snap.D[c.item] = add({ ...r.get(c.drain.join(',')) }, r.get(below(c).join(','))); }
        snap.O = total(M.meta.overflow.map(p => r.get(p.join(','))));
        snap.I = total(M.meta.inputs.map(p => r.get(p.join(','))));
        return snap;
    }
    const chestItems = (c, item) => ({ id: `minecraft:${item}`, count: c });
    const stacks = (item, n, per = 64) => { const l = []; for (; n > 0; n -= per) l.push([item, Math.min(per, n)]); return l; };
    function load(chestPos, list) {
        const items = list.map(([id, n], i) => `{Slot:${i}b,id:"minecraft:${id}",count:${n}}`).join(',');
        return `data merge block ${A(chestPos)} {Items:[${items}]}`;
    }

    // ---- 1. a mixed pile: every filtered kind, junk, unstackables, a 16-stack
    const feed = { cobblestone: 150, stone: 70, dirt: 200, sand: 33, oak_log: 128, coal: 90, diamond: 12, wheat: 64, bone: 77, redstone: 300, gunpowder: 45, apple: 1 };
    const junk = { poppy: 40, ender_pearl: 20, cod: 11 };
    let list = [];
    for (const [k, v] of Object.entries(feed)) list.push(...stacks(k, v));
    for (const [k, v] of Object.entries(junk)) list.push(...stacks(k, v, k === 'ender_pearl' ? 16 : 64));
    list.push(['diamond_sword', 1], ['iron_pickaxe', 1]);
    list = list.map((x, i) => [i * 7919 % 97, x]).sort((a, b) => a[0] - b[0]).map(x => x[1]); // a stable shuffle
    const chunks = [list.slice(0, 27), list.slice(27, 54), list.slice(54)];
    ok(chunks[2].length <= 27, `pile fits the 3 input chests (${list.length} stacks)`);
    const inTotal = {};
    for (const [id, n] of list) inTotal[id] = (inTotal[id] || 0) + n;
    const nIn = Object.values(inTotal).reduce((a, b) => a + b, 0);
    await exec(chunks.map((ch, i) => load(M.meta.inputs[i], ch)));
    const ticks1 = 14000;
    await sprint(ticks1);
    let s = await snapshot();
    const lines = [];
    let allRight = true, kTotal = 0;
    for (const c of M.meta.chests) {
        if (!(c.item in feed)) continue;
        const got = s.K[c.item][c.item] || 0, extraS = (s.S[c.item][c.item] || 0) - c.base, dr = s.D[c.item][c.item] || 0;
        const foreign = Object.keys(s.K[c.item]).filter(k => k !== c.item);
        const good = got === feed[c.item] && extraS === 0 && dr === 0 && foreign.length === 0;
        if (!good) allRight = false;
        kTotal += got;
        lines.push(`${c.item}: chest ${got}/${feed[c.item]}${good ? '' : ` (S extra ${extraS}, D ${dr}, foreign ${foreign})`}`);
    }
    console.log(lines.join('\n'));
    ok(allRight, 'every item kind landed in exactly its own chest, none left in filter or drain hoppers, no strangers in chests');
    const ovWant = { ...junk, diamond_sword: 1, iron_pickaxe: 1 };
    const ovOk = Object.entries(ovWant).every(([k, v]) => (s.O[k] || 0) === v) && Object.keys(s.O).length === Object.keys(ovWant).length;
    ok(ovOk, `overflow holds exactly the junk: ${JSON.stringify(s.O)}`);
    ok(Object.keys(s.I).length === 0, 'input chests are empty');
    const ovN = Object.values(s.O).reduce((a, b) => a + b, 0);
    ok(kTotal + ovN === nIn, `items in = out: ${nIn} in, ${kTotal} in chests + ${ovN} in overflow`);
    const st = M.meta.chests.every(c => (s.S[c.item][c.item] || 0) === c.base);
    ok(st, 'filter hoppers are back at their preload');

    // ---- 2. a full chest must not jam the line
    const coal = chestOf.coal;
    const full = []; for (let i = 0; i < 27; i++) full.push(['coal', 64]);
    const dia0 = (s.K.diamond.diamond || 0), ov0 = s.O.coal || 0;
    await exec([load(coal.chest, full)]);
    await exec([load(M.meta.inputs[0], stacks('coal', 1000)), load(M.meta.inputs[1], [['diamond', 20], ['cobblestone', 64], ['poppy', 5]])]);
    await sprint(14000);
    s = await snapshot();
    const kc = s.K.coal.coal || 0, dc = s.D.coal.coal || 0, sc = (s.S.coal.coal || 0) - coal.base, oc = s.O.coal || 0;
    console.log(`coal after 1000 into a full chest: chest ${kc}, drain ${dc}, filter extra ${sc}, overflow ${oc}`);
    ok(kc === 1728, 'full chest untouched (1728 coal)');
    ok(kc + dc + sc + oc === 1728 + 1000, `coal conserved: ${kc + dc + sc + oc} = 1728 + 1000`);
    ok(oc > 0 && oc === 1000 - dc - sc, `what did not fit went to overflow (${oc})`);
    ok((s.K.diamond.diamond || 0) === dia0 + 20 && (s.K.cobblestone.cobblestone || 0) === 150 + 64, 'items behind the full chest still sorted right (no jam)');
    ok((s.O.poppy || 0) === 45, 'junk still reaches overflow');
    ok(Object.keys(s.I).length === 0, 'line fully drained');

    // ---- 3. throughput: one input chest of cobblestone, 60 seconds
    const kStone0 = s.K.stone.stone || 0;
    await exec([load(M.meta.inputs[0], stacks('stone', 27 * 64).slice(0, 27))]);
    const T = 1200;
    await sprint(T);
    s = await snapshot();
    const moved = (s.K.stone.stone || 0) - kStone0;
    const latency = 60; // ticks the first item needs to reach its chest
    console.log(`throughput: ${moved} items sorted in ${T} ticks = ${(moved / ((T - latency) / 20)).toFixed(2)} items/s`);
    ok(moved > 100, 'throughput measured');
} catch (e) {
    console.log('ERROR', e.stack || e);
    fails++;
} finally {
    await stopWorld();
}
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
