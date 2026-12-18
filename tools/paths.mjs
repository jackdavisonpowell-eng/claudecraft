// Footpaths between the buildings of a quarter that stands: from door to door, around houses and trees, gently up and down
// the slopes, over water on small bridges. node tools/paths.mjs <world> <dir> --port N | --undo
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { Land } from '../mindcraft/src/agent/building/land.js';
import { survey } from '../mindcraft/src/agent/building/town.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), need = createRequire(path.join(ROOT, 'mindcraft/package.json')), registry = need('prismarine-registry')('1.21.6'), Block = need('prismarine-block')(registry);
const has = k => process.argv.includes(k), arg = (k, d) => (has(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const [world, where] = process.argv.slice(2), dir = path.resolve(where), t0 = Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)), file = f => path.join(dir, f), read = f => { try { return JSON.parse(fs.readFileSync(file(f), 'utf8')); } catch { return null; } };
const log = m => { const line = `[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`; console.log(line); fs.appendFileSync(file('log.txt'), line + '\n'); };
const con = c => { for (let t = 0; ; t++) try { fs.appendFileSync(path.join(ROOT, 'swarm/runs', world, 'console.txt'), c + '\n'); return; } catch (err) { if (t > 60) throw err; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } };
const send = async lines => { for (let i = 0; i < lines.length; i += 400) { con(lines.slice(i, i + 400).join('\n')); await sleep(220); } };
const hold = async (b, on) => { for (let x = b[0]; x <= b[2]; x += 128) for (let z = b[1]; z <= b[3]; z += 128) con(`forceload ${on ? 'add' : 'remove'} ${x} ${z} ${Math.min(b[2], x + 127)} ${Math.min(b[3], z + 127)}`); await sleep(on ? 2000 : 100); };
const giveBack = async () => { const old = read('paths.json'); if (!old) return 0; await hold(old.box, true); await send([...old.before].reverse().map(([x, y, z, s]) => `setblock ${x} ${y} ${z} ${s}`)); await sleep(500); await hold(old.box, false); fs.renameSync(file('paths.json'), file('paths.json.gone')); return old.before.length; };
if (has('--undo')) { log(`DONE: ${await giveBack()} blocks of paths are gone`); process.exit(0); }
await giveBack(); // laid anew after a change

const cave = read('cave.json'), spec = read('spec.json'), place = read('place.json'), box = read('box.json'), size = Math.max(box.x1 - box.x0, box.z1 - box.z0) + (cave ? 57 : 25), x0 = box.x0 - (cave ? 28 : 12), z0 = box.z0 - (cave ? 28 : 12);
const eye = need('mineflayer').createBot({ host: '127.0.0.1', port: +arg('--port', 55951), username: `surveyor${process.pid % 10000}`, auth: 'offline', version: '1.21.6', viewDistance: 12, checkTimeoutInterval: 180000 });
eye.on('error', e => log(e.message));
await new Promise((ok, no) => { eye.once('spawn', ok); eye.once('end', no); });
eye.physicsEnabled = false;
con(`gamemode spectator ${eye.username}`);
await sleep(800);
const goTo = async (x, z) => { con(`tp ${eye.username} ${x} 150 ${z}`); for (let t = 0; t < 100 && Math.hypot(eye.entity.position.x - x, eye.entity.position.z - z) > 3; t++) await sleep(100); };
const land = await Land.read(eye, x0, z0, size, goTo, cave), at = (x, y, z) => land.name(x0 + x, y, z0 + z), map = survey((a, b, c) => land.name(a, b, c), x0, z0, size, () => 'plains', cave ? cave.low + 1 : 30), I = (x, z) => x * size + z, inside = (x, z) => x > 1 && z > 1 && x < size - 2 && z < size - 2;

const SOFT = /^(short_grass|tall_grass|fern|large_fern|dandelion|poppy|.*_tulip|oxeye_daisy|azure_bluet|cornflower|allium|blue_orchid|lily_of_the_valley|pink_petals|wildflowers|bush|firefly_bush|leaf_litter|snow|dead_bush|sunflower|lilac|rose_bush|peony|sugar_cane|.*_carpet|.*_leaves|vine)$/, EARTH = /^(grass_block|dirt|coarse_dirt|podzol|rooted_dirt|moss_block|mud|sand|red_sand|gravel|stone|andesite|diorite|granite|clay|snow_block|sandstone|tuff|mycelium|deepslate|cobbled_deepslate|blackstone|basalt|smooth_basalt|dripstone_block|mossy_cobblestone|cobblestone)$/;
const houses = spec.parts.filter(p => !p.machine && p.size[1] > 2 && !(p.size[0] * p.size[2] > 5000)).map(p => ({ p, x0: place.x + p.at[0] - x0, z0: place.z + p.at[1] - z0, x1: place.x + p.at[0] + p.size[0] - 1 - x0, z1: place.z + p.at[1] + p.size[2] - 1 - z0, y: p.base ?? place.y }));
const shut = new Uint8Array(size * size), soil = new Uint8Array(size * size); // built upon; a walk there would go through a wall
for (let x = 0; x < size; x++) for (let z = 0; z < size; z++) { const i = I(x, z), g = map.h[i]; if (map.water[i]) continue; if (!EARTH.test(map.top[i] || '')) shut[i] = 1; for (let y = g + 1; y <= g + 3 && !shut[i]; y++) { const n = at(x, y, z); if (n && !SOFT.test(n)) shut[i] = 1; } if (!shut[i]) soil[i] = 1; }

// where one steps out of a house: the door closest to the middle of its front, or the middle of the front itself
const FACE = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };
const doorOf = h => {
    const [dx, dz] = FACE[h.p.front] || FACE.south, mx = dx ? (dx > 0 ? h.x1 : h.x0) : (h.x0 + h.x1) >> 1, mz = dz ? (dz > 0 ? h.z1 : h.z0) : (h.z0 + h.z1) >> 1;
    let best = null;
    for (let x = h.x0; x <= h.x1; x++) for (let z = h.z0; z <= h.z1; z++) for (let y = h.y; y <= h.y + 3; y++) if (/_door$/.test(at(x, y, z) || '')) { const d = Math.hypot(x - mx, z - mz); if (!best || d < best.d) best = { d, x, z }; }
    const want = best && best.d < Math.max(h.x1 - h.x0, h.z1 - h.z0) * 0.6 ? [best.x + dx, best.z + dz] : [mx + dx * 2, mz + dz * 2];
    let spot = null; // the closest open ground to it, outside rather than in a courtyard
    for (let a = -14; a <= 14; a++) for (let b = -14; b <= 14; b++) { const x = want[0] + a, z = want[1] + b; if (!inside(x, z) || !soil[I(x, z)] || Math.abs(map.h[I(x, z)] - h.y) > 3) continue; const d = Math.hypot(a, b) + (a * dx + b * dz < -1 ? 4 : 0); if (!spot || d < spot.d) spot = { d, x, z }; }
    return spot && { x: spot.x, z: spot.z, name: h.p.name, small: h.p.size[0] * h.p.size[2] < 260 };
};
const doors = houses.map(doorOf).filter(Boolean);
if (cave?.foot) doors.push({ x: cave.foot[0] - x0, z: cave.foot[1] - z0, name: 'the way up', small: false, foot: true }); // the ramp ends here
const on = new Uint8Array(size * size);
const heap = () => { const q = []; return { put(v) { q.push(v); let i = q.length - 1; while (i) { const p = (i - 1) >> 1; if (q[p][0] <= q[i][0]) break; [q[p], q[i]] = [q[i], q[p]]; i = p; } }, take() { const top = q[0], end = q.pop(); if (q.length) { q[0] = end; let i = 0; for (;;) { let l = 2 * i + 1; if (l >= q.length) break; if (l + 1 < q.length && q[l + 1][0] < q[l][0]) l++; if (q[i][0] <= q[l][0]) break; [q[i], q[l]] = [q[l], q[i]]; i = l; } } return top; }, get size() { return q.length; } }; };
const bend = Math.PI * 2 * ((Math.abs(x0 * 7 + z0) % 100) / 100);
const lift = i => (map.water[i] ? map.h[i] + 1 : map.h[i]), wander = (x, z) => { const s = Math.sin(x * 0.11 + z * 0.06 + bend) + Math.sin(x * 0.05 - z * 0.1 + 2 * bend); return 0.8 * (s + 2) / 2; }; // so that a way swings instead of running straight
function route(from, goal) { // shortest pleasant way from one spot to any cell of the goal
    const cost = new Float64Array(size * size).fill(Infinity), back = new Int32Array(size * size).fill(-1), q = heap(), s = I(from.x, from.z);
    cost[s] = 0; q.put([0, s]);
    while (q.size) {
        const [c, i] = q.take();
        if (c > cost[i]) continue;
        if (goal(i)) { const way = []; for (let k = i; k >= 0; k = back[k]) way.push(k); return way; }
        const x = Math.floor(i / size), z = i % size;
        for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
            const p = x + a, r = z + b, k = I(p, r);
            if (!inside(p, r) || shut[k]) continue;
            const up = Math.abs(lift(k) - lift(i)), tight = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([u, v]) => shut[I(p + u, r + v)]).length, n = c + Math.hypot(a, b) * ((on[k] ? 0.35 : 1) + wander(p, r) + (map.water[k] ? 3.2 : 0) + tight * 0.9 + (up === 1 ? 1.3 : up === 2 ? 5 : up > 2 ? up * 9 : 0));
            if (n < cost[k]) { cost[k] = n; back[k] = i; q.put([n, k]); }
        }
    }
    return null;
}
const ways = [];
if (doors.length) {
    const mid = [doors.reduce((s, d) => s + d.x, 0) / doors.length, doors.reduce((s, d) => s + d.z, 0) / doors.length], rest = [...doors].sort((a, b) => a.small - b.small || Math.hypot(a.x - mid[0], a.z - mid[1]) - Math.hypot(b.x - mid[0], b.z - mid[1]));
    // the main road: from one end of the quarter through its middle to the other end, everything else branches off it
    const big = doors.filter(d => !d.small), ends = (big.length > 1 ? big : doors).flatMap((a, i, l) => l.slice(i + 1).map(b => [a, b])).sort((p, q) => Math.hypot(q[0].x - q[1].x, q[0].z - q[1].z) - Math.hypot(p[0].x - p[1].x, p[0].z - p[1].z))[0];
    let heart = null;
    for (let a = -30; a <= 30; a++) for (let b = -30; b <= 30; b++) { const x = Math.round(mid[0]) + a, z = Math.round(mid[1]) + b; if (!inside(x, z)) continue; let room = 0; for (const u of [-5, 0, 5]) for (const v of [-5, 0, 5]) if (inside(x + u, z + v) && soil[I(x + u, z + v)]) room++; const d = Math.hypot(a, b) - room * 4; if (soil[I(x, z)] && (!heart || d < heart.d)) heart = { d, x, z }; }
    const legs = ends && heart ? ends.map(e => route(e, i => i === I(heart.x, heart.z))) : [];
    if (legs.length === 2 && legs.every(Boolean)) { const cells = [...legs[0], ...legs[1].reverse().slice(1)]; ways.push({ cells, main: true }); for (const i of cells) on[i] = 1; for (const e of ends) rest.splice(rest.indexOf(e), 1); }
    else { const first = rest.shift(); on[I(first.x, first.z)] = 1; }
    while (rest.length) { const d = rest.shift(), w = route(d, i => on[i]); if (!w) { log(`no way on foot to ${d.name}`); continue; } ways.push({ cells: w, small: d.small }); for (const i of w) on[i] = 1; }
}
// ---- laying: an even line, three wide, loose at its edges
const mix = (spec.paths || []).filter(b => registry.blocksByName[b] && registry.blocksByName[b].boundingBox === 'block' && !/ice|glass|leaves|slab|stairs/.test(b)), PAVE = mix.length >= 2 ? mix : ['dirt_path', 'dirt_path', 'gravel', 'coarse_dirt', 'cobblestone'], slabFor = ['cobblestone', 'stone_brick', 'mossy_cobblestone', 'sandstone', 'brick', 'mud_brick', 'spruce', 'oak', 'dark_oak', 'cherry', 'andesite', 'polished_andesite', 'granite', 'tuff', 'blackstone'].find(s => PAVE.some(b => b.startsWith(s))) || 'cobblestone', WOOD = ['spruce', 'oak', 'dark_oak', 'cherry', 'birch', 'mangrove'].find(w => registry.blocksByName[`${w}_planks`] && String(spec.style || '').includes(w)) || 'spruce';
const full = (spec.road || []).filter(b => registry.blocksByName[b] && registry.blocksByName[b].boundingBox === 'block' && !/ice|glass|leaves|slab|stairs|path/.test(b)), ROAD = full.length >= 2 ? full.slice(0, -1) : ['stone_bricks', 'stone_bricks', 'cracked_stone_bricks', 'andesite', 'cobblestone', 'mossy_stone_bricks'], CURB = full.length >= 2 ? full.at(-1) : 'polished_andesite'; // a paved street with a curb; the last block of the list is the curb
let seed = size * 77 + 5; const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const near = new Map(); // column -> { d: from the middle, h: height of the way there, wet }
const lamps = [];
// steps of a grid turned into a soft line: every piece moves to the middle of its neighbours, as long as nothing stands there
for (const w of ways) {
    let p = w.cells.map(i => [Math.floor(i / size), i % size]);
    for (let t = 0; t < (w.main ? 40 : 16); t++) p = p.map(([x, z], k) => { if (!k || k === p.length - 1) return [x, z]; const a = [(p[k - 1][0] + x * 2 + p[k + 1][0]) / 4, (p[k - 1][1] + z * 2 + p[k + 1][1]) / 4], r = w.main ? 2 : 1; for (const [u, v] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) if (shut[I(Math.round(a[0] + u), Math.round(a[1] + v))]) return [x, z]; return a; });
    w.cells = p.map(([x, z]) => I(Math.round(x), Math.round(z))).filter((i, k, l) => i !== l[k - 1]);
}
for (const w of ways) {
    const raw = w.cells.map(i => lift(i)), n = raw.length; let high = raw.map((_, i) => { let s = 0, c = 0; for (let k = -4; k <= 4; k++) if (raw[i + k] !== undefined) { s += raw[i + k]; c++; } return s / c; });
    w.cells.forEach((i, k) => { if (map.water[i]) high[k] = Math.max(high[k], raw[k]); });
    high[0] = raw[0];
    for (let t = 0; t < 60; t++) for (let k = 1; k < n; k++) { if (high[k] > high[k - 1] + 0.5) high[k - 1] = high[k] - 0.5; if (high[k] < high[k - 1] - 0.5) high[k] = high[k - 1] - 0.5; }
    const met = near.get(w.cells[n - 1]); if (met) for (let k = 0; k < 8 && n - 1 - k >= 0; k++) high[n - 1 - k] += (met.h - high[n - 1]) * (1 - k / 8) * (k ? 1 : 1);
    const R = w.main ? 2.9 : w.small ? 1.1 : 1.75;
    w.cells.forEach((i, k) => { const x = Math.floor(i / size), z = i % size; for (let a = -4; a <= 4; a++) for (let b = -4; b <= 4; b++) { const d = Math.hypot(a, b), j = I(x + a, z + b); if (d > R + 0.6 || !inside(x + a, z + b) || shut[j]) continue; const old = near.get(j); if (!old || d / R < old.d / old.R - 0.01) near.set(j, { d, h: old && old.way !== w ? old.h : high[k], wet: !!map.water[i], R, way: w }); } if (k % 11 === 5 && !map.water[i]) lamps.push([x, z, high[k]]); });
}
const set = new Map(), put = (x, y, z, s) => set.set(`${x},${y},${z}`, s);
let bridge = 0;
for (const [i, c] of near) {
    const x = Math.floor(i / size), z = i % size, half = Math.round(c.h * 2) / 2, y = Math.floor(half), step = half > y, g = map.h[i];
    if (map.water[i]) {
        if (!c.wet && c.d > 1) continue;
        bridge++;
        const edge = c.d > c.R - 0.75;
        if (step) { put(x, y, z, `${WOOD}_slab[type=top]`); put(x, y + 1, z, `${WOOD}_slab[type=bottom]`); } else put(x, y, z, `${WOOD}_planks`);
        for (let k = y + (step ? 2 : 1); k <= y + 4; k++) if (at(x, k, z)) put(x, k, z, 'air');
        if (edge && ![[1, 0], [-1, 0], [0, 1], [0, -1]].every(([a, b]) => near.has(I(x + a, z + b)))) { put(x, y + 1, z, `${WOOD}_fence`); if ((x + z) % 5 === 0) for (let k = y - 1; k > y - 12 && (at(x, k, z) === 'water' || !at(x, k, z)); k--) put(x, k, z, `${WOOD}_fence[waterlogged=${at(x, k, z) === 'water'}]`); }
        continue;
    }
    if (c.d > c.R && (c.way.main || rand() < 0.62)) continue; // ragged edge
    const curb = c.way.main && c.d > c.R - 0.8;
    if (Math.abs(g - y) > 4) continue;
    for (let k = g; k < y; k++) put(x, k, z, 'dirt');
    for (let k = y + 1; k <= Math.max(g, y) + 3; k++) { const n = at(x, k, z); if (n && (SOFT.test(n) || EARTH.test(n))) put(x, k, z, 'air'); }
    const b = c.way.main ? (curb ? CURB : ROAD[Math.floor(rand() * ROAD.length)]) : PAVE[Math.floor(rand() * PAVE.length)];
    put(x, y, z, step && b === 'dirt_path' ? 'coarse_dirt' : b);
    if (step) put(x, y + 1, z, `${slabFor}_slab[type=bottom]`);
}
let lit = 0;
for (const [x, z, h] of lamps) { // beside the way, on a post
    const s = [[0, 3], [3, 0], [0, -3], [-3, 0], [2, 2], [-2, 2], [2, -2], [-2, -2], [0, 4], [4, 0], [0, -4], [-4, 0], [3, 3], [-3, 3], [3, -3], [-3, -3]].map(([a, b]) => [x + a, z + b]).find(([a, b]) => inside(a, b) && soil[I(a, b)] && !near.has(I(a, b)) && Math.abs(map.h[I(a, b)] - h) < 2.5 && !houses.some(q => a >= q.x0 && a <= q.x1 && b >= q.z0 && b <= q.z1));
    if (!s) continue;
    const y = map.h[I(...s)];
    put(s[0], y + 1, s[1], `${WOOD}_fence`); put(s[0], y + 2, s[1], `${WOOD}_fence`); put(s[0], y + 3, s[1], 'lantern[hanging=false]');
    lit++;
}
const state = id => { if (!id) return 'air'; const b = Block.fromStateId(id, 0), q = Object.entries(b.getProperties()); return b.name + (q.length ? `[${q.map(e => e.join('=')).join(',')}]` : ''); };
const LATE = /fence|lantern|slab/, list = [...set].map(([k, s]) => { const [x, y, z] = k.split(',').map(Number); return [x0 + x, y, z0 + z, s]; }), area = [x0, z0, x0 + size - 1, z0 + size - 1];
fs.writeFileSync(file('paths.json'), JSON.stringify({ box: area, before: list.map(([x, y, z]) => [x, y, z, state(land.at(x, y, z))]) }));
await hold(area, true);
const line = ([x, y, z, s]) => `setblock ${x} ${y} ${z} ${s}`;
await send([...list.filter(c => c[3] === 'air').sort((a, b) => b[1] - a[1]), ...list.filter(c => c[3] !== 'air' && !LATE.test(c[3])).sort((a, b) => a[1] - b[1]), ...list.filter(c => LATE.test(c[3])).sort((a, b) => a[1] - b[1])].map(line));
await sleep(1200);
const now = await Land.read(eye, x0, z0, size, goTo, cave), miss = list.filter(([x, y, z, s]) => (now.name(x, y, z) || 'air') !== s.replace(/\[.*/, ''));
if (miss.length) await send(miss.map(line));
await hold(area, false);
eye.quit();
log(`DONE: ${ways.some(w => w.main) ? 'a main road and ' : ''}${ways.filter(w => !w.main).length} paths to ${doors.length} doors, ${near.size} columns, ${bridge} of them bridge, ${lit} lamps, ${list.length - miss.length} of ${list.length} blocks at once`);
await sleep(300);
process.exit(0);
