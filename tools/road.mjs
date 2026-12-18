// A road between two places that stand already: node tools/road.mjs <world> <dir> --from <town or project dir> --to <dir> --port N [--taken boxes.json] [--draw] | --undo
// It goes from gate to gate, finds its own way around hills, water and whatever else stands there, crosses water on
// bridges and deep hills in tunnels, and gets lamps and signposts. The server lays it, piece by piece.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { Land } from '../mindcraft/src/agent/building/land.js';
import { survey, fellTrees } from '../mindcraft/src/agent/building/town.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), need = createRequire(path.join(ROOT, 'mindcraft/package.json')), registry = need('prismarine-registry')('1.21.6'), Block = need('prismarine-block')(registry);
const has = k => process.argv.includes(k), arg = (k, d) => (has(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const [world, where] = process.argv.slice(2), dir = path.resolve(where), t0 = Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)), file = f => path.join(dir, f);
fs.mkdirSync(dir, { recursive: true });
const log = m => { const line = `[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`; console.log(line); fs.appendFileSync(file('log.txt'), line + '\n'); };
const con = c => { // the server takes this file away several times a second, and others write to it too
    for (let t = 0; ; t++) try { fs.appendFileSync(path.join(ROOT, 'swarm/runs', world, 'console.txt'), c + '\n'); return; } catch (err) { if (t > 60) throw err; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); }
};
const load = f => JSON.parse(fs.readFileSync(f, 'utf8')), ID = (x, y, z) => `${x},${y},${z}`;
// lines of equal blocks as one fill each
const runs = cells => {
    const out = [], seen = new Set();
    for (const [k, s] of cells) {
        if (seen.has(k)) continue;
        const [x, y, z] = k.split(',').map(Number);
        let a = x, b = x;
        while (cells.get(ID(a - 1, y, z)) === s && !seen.has(ID(a - 1, y, z))) a--;
        while (cells.get(ID(b + 1, y, z)) === s && !seen.has(ID(b + 1, y, z))) b++;
        for (let i = a; i <= b; i++) seen.add(ID(i, y, z));
        out.push(a === b ? `setblock ${x} ${y} ${z} ${s}` : `fill ${a} ${y} ${z} ${b} ${y} ${z} ${s}`);
    }
    return out;
};
const HANGS = /lantern|sign|torch|grass$|fern|flower|poppy|dandelion|tulip|bush|vine|snow$|carpet|rail|button|azalea|petals|litter|daisy|allium|bluet|orchid|cornflower|lily|sugar_cane|bamboo|mushroom$|kelp|seagrass/;
const inOrder = cells => { // what carries comes first, what is dug away before it
    const part = f => new Map([...cells].filter(([, s]) => f(s)).sort((a, b) => a[0].split(',')[1] - b[0].split(',')[1]));
    return [...runs(part(s => s === 'air')), ...runs(part(s => s !== 'air' && !HANGS.test(s.split('[')[0].split('{')[0]))), ...runs(part(s => s !== 'air' && HANGS.test(s.split('[')[0].split('{')[0])))];
};

if (has('--undo')) {
    const before = new Map(load(file('before.json'))), box = load(file('box.json'));
    con(`forceload add ${box.x0} ${box.z0} ${box.x1} ${box.z1}`); await sleep(1500);
    const lines = inOrder(before);
    for (let i = 0; i < lines.length; i += 300) { con(lines.slice(i, i + 300).join('\n')); await sleep(250); }
    await sleep(1000);
    con(`forceload remove ${box.x0} ${box.z0} ${box.x1} ${box.z1}`);
    log(`DONE: the road is gone, ${before.size} blocks are as they were`);
    process.exit(0);
}

// ---- the two ends
const place = d => {
    if (fs.existsSync(path.join(d, 'grid.json'))) {
        const g = load(path.join(d, 'grid.json')), cells = g.cells.map(([i, u, y]) => ({ x: g.x0 + Math.floor(i / g.size), z: g.z0 + i % g.size, u, y })), roads = cells.filter(c => c.u === 1);
        const ends = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => { const out = p => p.x * dx + p.z * dz, far = Math.max(...roads.map(out)), row = roads.filter(p => out(p) === far); return { ...row[row.length >> 1], dx, dz }; });
        return { name: load(path.join(d, 'concept.json')).name, cells, ends };
    }
    const b = load(path.join(d, 'box.json')), mx = (b.x0 + b.x1) >> 1, mz = (b.z0 + b.z1) >> 1, y = fs.existsSync(path.join(d, 'place.json')) ? load(path.join(d, 'place.json')).y : null, cells = [];
    for (let x = b.x0; x <= b.x1; x++) for (let z = b.z0; z <= b.z1; z++) cells.push({ x, z, u: 2, y });
    return { name: load(path.join(d, 'spec.json')).name, cells, ends: [{ x: b.x1 + 1, z: mz, dx: 1, dz: 0, y }, { x: b.x0 - 1, z: mz, dx: -1, dz: 0, y }, { x: mx, z: b.z1 + 1, dx: 0, dz: 1, y }, { x: mx, z: b.z0 - 1, dx: 0, dz: -1, y }] };
};
const A = place(path.resolve(arg('--from'))), B = place(path.resolve(arg('--to')));
// the pair of gates with the shortest way; a gate that looks away from the other place costs extra
const pairs = A.ends.flatMap(a => B.ends.map(b => { const x = b.x - a.x, z = b.z - a.z, d = Math.hypot(x, z) || 1; return { a, b, cost: d + 60 * (1 - (a.dx * x + a.dz * z) / d) + 60 * (1 + (b.dx * x + b.dz * z) / d) }; })).sort((p, q) => p.cost - q.cost);
if (Math.hypot(pairs[0].a.x - pairs[0].b.x, pairs[0].a.z - pairs[0].b.z) > 800) { log('DONE: no road, the places are more than 800 blocks apart'); process.exit(0); }

// ---- the land in between
const eye = need('mineflayer').createBot({ host: arg('--host', '127.0.0.1'), port: +arg('--port', 55951), username: `surveyor${process.pid % 10000}`, auth: 'offline', version: '1.21.6', viewDistance: 12, checkTimeoutInterval: 180000 });
eye.on('error', e => log(e.message));
await new Promise((ok, no) => { eye.once('spawn', ok); eye.once('end', no); });
eye.physicsEnabled = false;
con(`gamemode spectator ${eye.username}`);
await sleep(800);
const goTo = async (x, z) => { con(`tp ${eye.username} ${x} 150 ${z}`); for (let t = 0; t < 100 && Math.hypot(eye.entity.position.x - x, eye.entity.position.z - z) > 3; t++) await sleep(100); };
// the other towns by their streets and houses, not by the whole square they were planned on: there is a way between those
const family = path.dirname(path.resolve(arg('--from'))), gridBoxes = new Set(), others = [];
for (const d of fs.readdirSync(family).map(f => path.join(family, f)).filter(d => fs.existsSync(path.join(d, 'grid.json')) && fs.existsSync(path.join(d, 'box.json')))) {
    const b = load(path.join(d, 'box.json')), g = load(path.join(d, 'grid.json'));
    gridBoxes.add([b.x0, b.x1, b.z0, b.z1].join());
    if (![arg('--from'), arg('--to')].some(p => path.resolve(p) === path.resolve(d))) for (const [i, u, y] of g.cells) others.push({ x: g.x0 + Math.floor(i / g.size), z: g.z0 + i % g.size, u, y });
}
const taken = (has('--taken') ? load(arg('--taken')) : []).filter(b => !b.road && !gridBoxes.has([b.x0, b.x1, b.z0, b.z1].join()));
// the nearest gates first; when nothing leads from one to the other the next pair, and a wider look at the land
let from, to, x0, z0, size, land, map, raw = null;
const nameAt = (x, y, z) => land.name(x, y, z), I = (x, z) => (x - x0) * size + z - z0, inside = (x, z) => x >= x0 && z >= z0 && x < x0 + size && z < z0 + size;
const theirs = new Map();
for (const c of [...A.cells, ...B.cells, ...others]) theirs.set(`${c.x},${c.z}`, c);
const best2 = pairs.filter(p => Math.hypot(p.a.x - p.b.x, p.a.z - p.b.z) < 800).slice(0, 8), all = best2.flatMap(p => [p.a, p.b]);
for (const [group, EDGE] of [[best2.slice(0, 1), 50], [best2, 60], [best2, 170]]) {
    const pts = EDGE === 50 ? [group[0].a, group[0].b] : all, xs = pts.map(p => p.x), zs = pts.map(p => p.z);
    size = Math.min(1100, Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) + 2 * EDGE); x0 = Math.min(...xs) - EDGE; z0 = Math.min(...zs) - EDGE;
    land = await Land.read(eye, x0, z0, size, goTo); map = survey(nameAt, x0, z0, size, (x, y, z) => land.biome(x, y, z));
    for (const p of group) { ({ a: from, b: to } = p); raw = way(); if (raw) break; }
    if (raw) break;
    log(`no way from ${A.name} to ${B.name} yet, looking wider`);
}
if (!raw) { log('DONE: no road, there is no free way between them'); process.exit(0); }
log(`from ${A.name} ${from.x},${from.z} to ${B.name} ${to.x},${to.z}`);

// ---- the way: what stands is a wall, with a hand's breadth around it
function way() {
const shut = new Uint8Array(size * size);
const block = (x, z, r) => { for (let i = -r; i <= r; i++) for (let k = -r; k <= r; k++) if (inside(x + i, z + k)) shut[I(x + i, z + k)] = 1; };
for (const c of theirs.values()) if (inside(c.x, c.z)) block(c.x, c.z, 4);
for (const b of taken) {
    if ([from, to].some(e => e.x >= b.x0 - 2 && e.x <= b.x1 + 2 && e.z >= b.z0 - 2 && e.z <= b.z1 + 2)) continue; // the two places themselves
    for (let x = Math.max(x0, b.x0 - 5); x <= Math.min(x0 + size - 1, b.x1 + 5); x++) for (let z = Math.max(z0, b.z0 - 5); z <= Math.min(z0 + size - 1, b.z1 + 5); z++) shut[I(x, z)] = 1;
}
for (const e of [from, to]) for (let k = 0; k <= 14; k++) for (let w = -2; w <= 2; w++) { const x = e.x + e.dx * k + e.dz * w, z = e.z + e.dz * k + e.dx * w; if (inside(x, z)) shut[I(x, z)] = 0; } // straight out of the gate
const STEP = 2, N = Math.ceil(size / STEP), cellOf = e => Math.floor((e.x - x0) / STEP) * N + Math.floor((e.z - z0) / STEP), start = cellOf(from), goal = cellOf(to), best = new Float64Array(N * N).fill(Infinity), came = new Int32Array(N * N).fill(-1);
const real = i => [x0 + Math.floor(i / N) * STEP, z0 + (i % N) * STEP], heap = [[0, start]];
const push = e => { heap.push(e); for (let i = heap.length - 1; i > 0;) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; for (let i = 0; ;) { let m = i; for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && heap[c][0] < heap[m][0]) m = c; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
best[start] = 0;
while (heap.length) {
    const [, i] = pop();
    if (i === goal) break;
    const [x, z] = real(i), h = map.h[I(x, z)];
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        const X = x + dx * STEP, Z = z + dz * STEP;
        if ((!dx && !dz) || !inside(X, Z) || shut[I(X, Z)]) continue;
        const q = I(X, Z), j = Math.floor((X - x0) / STEP) * N + Math.floor((Z - z0) / STEP), far = STEP * Math.hypot(dx, dz), c = best[i] + far * (map.water[q] ? 2.2 : 1) + Math.min(9, Math.abs(map.h[q] - h)) * 2.5;
        if (c < best[j] - 1e-9) { best[j] = c; came[j] = i; const [gx, gz] = real(goal); push([c + Math.hypot(gx - X, gz - Z), j]); }
    }
}
if (best[goal] === Infinity) return null;
const raw = [];
for (let i = goal; i !== -1; i = came[i]) raw.unshift(real(i));
raw[0] = [from.x, from.z]; raw[raw.length - 1] = [to.x, to.z];
return raw;
}
// soft bends, a point every half block
const soft = raw.map((p, i) => { const r = Math.min(7, i, raw.length - 1 - i), w = raw.slice(i - r, i + r + 1); return [0, 1].map(k => w.reduce((s, q) => s + q[k], 0) / w.length); }), line = [];
for (let i = 1; i < soft.length; i++) { const [a, b] = [soft[i - 1], soft[i]], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2)); for (let k = 0; k < n; k++) line.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); }
line.push(soft.at(-1));

// ---- how high it runs: along the ground, never steeper than one in four, over water well clear of it
const SLOPE = 0.125, n = line.length, ground = line.map(([x, z]) => { const s = []; let wet = false; for (let i = -2; i <= 2; i++) for (let k = -2; k <= 2; k++) { const q = I(Math.round(x) + i, Math.round(z) + k); if (map.top[q]) s.push(map.h[q]); wet ||= !!map.water[q]; } s.sort((a, b) => a - b); return { h: s[s.length >> 1] ?? 64, wet }; });
const wish = ground.map(g => g.h + (g.wet ? 3 : 0)), ends = [from.y ?? ground[0].h, to.y ?? ground.at(-1).h];
const limit = (v, up) => { const o = [...v]; for (let i = 1; i < n; i++) o[i] = up ? Math.max(o[i], o[i - 1] - SLOPE) : Math.min(o[i], o[i - 1] + SLOPE); for (let i = n - 2; i >= 0; i--) o[i] = up ? Math.max(o[i], o[i + 1] - SLOPE) : Math.min(o[i], o[i + 1] + SLOPE); return o; };
const over = limit(wish, true), under = limit(wish, false), steep = Math.max(SLOPE, Math.abs(ends[0] - ends[1]) / (n - 1) + 0.01);
let high = over.map((v, i) => (ground[i].wet ? v : (v + under[i]) / 2));
for (let r = 0; r < 3; r++) high = high.map((_, i) => { let s = 0, c = 0; for (let k = -10; k <= 10; k++) if (high[i + k] !== undefined) { s += high[i + k]; c++; } return s / c; });
high = high.map((v, i) => Math.max(ends[0] - steep * i, ends[1] - steep * (n - 1 - i), Math.min(ends[0] + steep * i, ends[1] + steep * (n - 1 - i), v)));

// ---- the blocks
const tops = {}; // paved like the streets it leads to
for (const c of [...A.cells, ...B.cells]) if (c.u === 1 && inside(c.x, c.z)) { const b = nameAt(c.x, c.y, c.z); if (b && registry.blocksByName[b]?.boundingBox === 'block' && !/grass_block|^dirt$|stairs|slab|leaves|log|glass|lantern|coarse|gravel|sand$|powder/.test(b)) tops[b] = (tops[b] || 0) + 1; }
const PAVE = Object.entries(tops).sort((a, b) => b[1] - a[1]).map(e => e[0]).filter(b => b !== 'dirt_path').slice(0, 3);
if (!PAVE.length) PAVE.push('stone_bricks', 'cobblestone', 'andesite');
const SLAB = { stone_bricks: 'stone_brick_slab', bricks: 'brick_slab', mud_bricks: 'mud_brick_slab', polished_andesite: 'polished_andesite_slab' }, slabOf = b => [SLAB[b], `${b}_slab`].find(s => s && registry.blocksByName[s]) || 'stone_brick_slab';
const near = new Map();
line.forEach(([x, z], i) => { for (let a = Math.floor(x - 11); a <= x + 11; a++) for (let b = Math.floor(z - 11); b <= z + 11; b++) { const d = Math.hypot(a - x, b - z), k = `${a},${b}`, o = near.get(k); if (inside(a, b) && d <= 11 && (!o || d < o.d - 1e-9)) near.set(k, { x: a, z: b, d, i }); } });
const want = new Map(), step = new Map(), set = (x, y, z, s, i) => { const k = ID(x, y, z); want.set(k, s); step.set(k, i); }, kinds = { bridge: 0, tunnel: 0, plain: 0 };
const kind = line.map((_, i) => { const d = high[i] - ground[i].h; return ground[i].wet || d > 4 ? 'bridge' : d < -7 ? 'tunnel' : 'plain'; });
for (const k of kind) kinds[k]++;
const used = new Uint8Array(size * size), noise = (x, z) => { const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453; return s - Math.floor(s); };
const mine = c => !theirs.has(`${c.x},${c.z}`);
for (const c of near.values()) {
    if (!mine(c)) continue;
    const half = Math.round(high[c.i] * 2) / 2, y = Math.floor(half), q = I(c.x, c.z), g = map.h[q], mode = kind[c.i], set_ = (yy, s) => set(c.x, yy, c.z, s, c.i);
    if (c.d <= 3.6) {
        used[q] = 1;
        const rim = c.d > 2.6, pave = PAVE[Math.floor(noise(c.x, c.z) ** 1.6 * PAVE.length)];
        for (let k = 1; k <= 5; k++) set_(y + k, 'air');
        if (mode === 'plain') for (let k = 6; k <= g + 1 - y; k++) set_(y + k, 'air');
        set_(y, rim ? 'stone_bricks' : pave);
        if (!rim && half > y) set_(y + 1, `${slabOf(pave)}[type=bottom]`);
        if (rim && mode === 'bridge') set_(y + 1, 'stone_brick_wall');
        if (mode === 'bridge') { set_(y - 1, rim ? 'stone_brick_stairs[half=top]' : 'stone_bricks'); if (rim) want.delete(ID(c.x, y - 1, c.z)); } else for (let k = y - 1; k >= Math.min(y - 1, g); k--) set_(k, 'dirt');
        if (mode === 'tunnel') { set_(y + 5, 'stone_bricks'); if (rim) for (let k = 1; k <= 4; k++) set_(y + k, 'stone_bricks'); }
    } else if (mode === 'plain') { // the bank slopes away from the road
        const lean = Math.ceil((c.d - 3.6) / 1.2);
        if (g > y + lean) { used[q] = 1; for (let k = y + lean + 1; k <= g + 1; k++) set_(k, 'air'); set_(y + lean, 'grass_block'); }
        else if (g < y - lean && !map.water[q]) { for (let k = g; k < y - lean; k++) set_(k, 'dirt'); set_(y - lean, 'grass_block'); }
    }
}
// pillars under bridges, lamps on the rim, lanterns in tunnels
for (let i = 12; i < n - 12; i++) {
    const [x, z] = line[i], [ax, az] = line[Math.max(0, i - 3)], [bx, bz] = line[Math.min(n - 1, i + 3)], l = Math.hypot(bx - ax, bz - az) || 1, sx = -(bz - az) / l, sz = (bx - ax) / l, y = Math.floor(Math.round(high[i] * 2) / 2);
    if (kind[i] === 'bridge' && i % 20 === 0) for (const [px, pz] of [-2, -1, 0, 1, 2].flatMap(w => [0, 1].map(v => [Math.round(x + sx * w + sz * v), Math.round(z + sz * w - sx * v)]))) {
        if (!inside(px, pz) || !mine({ x: px, z: pz })) continue;
        for (let k = y - 2; k > 41; k--) { const b = nameAt(px, k, pz); if (b && !/water|lava|kelp|seagrass|leaves|_log$|grass$|fern|vine|lily/.test(b)) break; set(px, k, pz, 'stone_bricks', i); }
    }
    if (i % 24 === 0 && kind[i] !== 'tunnel') {
        const side = (i / 24) % 2 ? 1 : -1, c = [...near.values()].filter(q => mine(q) && Math.abs(q.i - i) < 5 && q.d > 2.6 && q.d <= 3.6 && ((q.x - x) * sx + (q.z - z) * sz) * side > 0).sort((p, q) => Math.abs(p.i - i) - Math.abs(q.i - i))[0];
        if (c) { const Y = Math.floor(Math.round(high[c.i] * 2) / 2); set(c.x, Y + 1, c.z, 'stone_brick_wall', i); set(c.x, Y + 2, c.z, 'spruce_fence', i); set(c.x, Y + 3, c.z, 'spruce_fence', i); set(c.x, Y + 4, c.z, 'lantern', i); }
    }
    if (i % 16 === 0 && kind[i] === 'tunnel') set(Math.round(x), y + 4, Math.round(z), 'lantern[hanging=true]', i);
}
const words = t => { const out = ['']; for (const w of t.split(/\s+/)) if ((out.at(-1) + ' ' + w).trim().length > 14 && out.at(-1)) out.push(w); else out[out.length - 1] = (out.at(-1) + ' ' + w).trim(); return [...out, '', '', ''].slice(0, 3); };
for (const [i, other] of [[18, B.name], [n - 19, A.name]]) {
    const c = [...near.values()].filter(q => mine(q) && Math.abs(q.i - i) < 8 && q.d > 2.6 && q.d <= 3.6 && kind[q.i] === 'plain' && !want.get(ID(q.x, Math.floor(Math.round(high[q.i] * 2) / 2) + 1, q.z))?.includes('wall')).sort((p, q) => Math.abs(p.i - i) - Math.abs(q.i - i))[0];
    if (!c) continue;
    const Y = Math.floor(Math.round(high[c.i] * 2) / 2), turn = e => ((Math.round(Math.atan2(-e.dx, e.dz) * 8 / Math.PI) % 16) + 16) % 16, e = i < n / 2 ? from : to, text = [...words(other), `${Math.round(n / 2)} blocks`].map(t => JSON.stringify(t).replace(/'/g, "\\'"));
    set(c.x, Y + 1, c.z, `oak_sign[rotation=${turn({ dx: -e.dx, dz: -e.dz })}]{front_text:{messages:[${text.join(',')}]},is_waxed:1b}`, i);
}
for (const t of fellTrees(nameAt, map, used)) { const p = t.pos || t, k = ID(p.x, p.y, p.z); if (!want.has(k) && !theirs.has(`${p.x},${p.z}`)) { want.set(k, 'air'); step.set(k, near.get(`${p.x},${p.z}`)?.i ?? 0); } }
for (const [k, s] of want) { const [x, y, z] = k.split(',').map(Number); if (s === 'air' && !land.name(x, y, z)) want.delete(k); }
log(`${Math.round(n / 2)} blocks long, ${kinds.bridge >> 1} on bridges, ${kinds.tunnel >> 1} in tunnels, ${want.size} blocks, paved with ${PAVE.join(', ')}`);
const plain = s => s.split('[')[0].split('{')[0], posOf = k => { const [x, y, z] = k.split(',').map(Number); return { x, y, z }; };
land.picture(file('plan.json'), [...want].map(([k, s]) => ({ pos: posOf(k), block: plain(s) })));
const xs = [...near.values()].filter(c => c.d <= 4), box = { x0: Math.min(...xs.map(c => c.x)), x1: Math.max(...xs.map(c => c.x)), z0: Math.min(...xs.map(c => c.z)), z1: Math.max(...xs.map(c => c.z)) };
if (has('--draw')) { eye.quit(); await sleep(300); process.exit(0); }

// ---- build
if (!fs.existsSync(file('before.json'))) fs.writeFileSync(file('before.json'), JSON.stringify([...want.keys()].map(k => { const p = posOf(k), b = Block.fromStateId(land.at(p.x, p.y, p.z), 0), q = Object.entries(b.getProperties()); return [k, b.name === 'air' || !land.at(p.x, p.y, p.z) ? 'air' : b.name + (q.length ? `[${q.map(e => e.join('=')).join(',')}]` : '')]; })));
fs.writeFileSync(file('box.json'), JSON.stringify(box));
fs.writeFileSync(file('road.json'), JSON.stringify({ name: arg('--name', `Road from ${A.name} to ${B.name}`), from: path.resolve(arg('--from')), to: path.resolve(arg('--to')), line: line.filter((_, i) => i % 8 === 0).map(([x, z], i) => [Math.round(x), Math.round(high[i * 8]), Math.round(z)]) }));
con(`forceload add ${box.x0} ${box.z0} ${box.x1} ${box.z1}`);
await sleep(1500);
for (let i = 0; i < n; i += 24) { // twelve blocks at a time, so it can be seen coming
    const lines = inOrder(new Map([...want].filter(([k]) => step.get(k) >= i && step.get(k) < i + 24)));
    for (let k = 0; k < lines.length; k += 300) { con(lines.slice(k, k + 300).join('\n')); await sleep(200); }
    await sleep(250);
}
await sleep(2500);
const now = await Land.read(eye, x0, z0, size, goTo);
let good = 0;
const off = {};
for (const [k, s] of want) { const p = posOf(k), b = now.name(p.x, p.y, p.z) || 'air'; if (b === plain(s) || (plain(s) === 'dirt' && b === 'grass_block') || (plain(s) === 'grass_block' && b === 'dirt')) good++; else off[`${plain(s)} is ${b}`] = (off[`${plain(s)} is ${b}`] || 0) + 1; }
now.picture(file('now.json'));
con(`forceload remove ${box.x0} ${box.z0} ${box.x1} ${box.z1}`);
if (good < want.size) log(`not as planned: ${JSON.stringify(Object.entries(off).sort((a, b) => b[1] - a[1]).slice(0, 8))}`);
eye.quit();
log(`DONE: road of ${Math.round(n / 2)} blocks, ${good} of ${want.size} blocks as planned`);
await sleep(300);
process.exit(0);
