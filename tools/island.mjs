// Turns a flat slab that was laid over water into a real island: a ragged coast with bays and capes, beaches, shallows that
// slope down to the sea floor, soft dunes and hills where nothing stands, rocks, reeds, flowers and trees.
// node tools/island.mjs <world> <project dir> [--taken f] [--dry] [--look] --port N | --undo
// Houses, streets and neighbours stay as they are. While the place is still being built only the coast grows.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { Land } from '../mindcraft/src/agent/building/land.js';
import { survey } from '../mindcraft/src/agent/building/town.js';
import { made } from '../mindcraft/src/agent/building/blend.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), need = createRequire(path.join(ROOT, 'mindcraft/package.json')), registry = need('prismarine-registry')('1.21.6'), Block = need('prismarine-block')(registry);
const has = k => process.argv.includes(k), arg = (k, d, n = 1) => (has(k) ? (n === 1 ? process.argv[process.argv.indexOf(k) + 1] : process.argv.slice(process.argv.indexOf(k) + 1, process.argv.indexOf(k) + 1 + n)) : d), read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const [world, where] = process.argv.slice(2), dir = path.resolve(where), t0 = Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)), file = f => path.join(dir, f);
fs.mkdirSync(dir, { recursive: true });
const log = m => { const line = `[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`; console.log(line); fs.appendFileSync(file('log.txt'), line + '\n'); };
const con = c => { for (let t = 0; ; t++) try { fs.appendFileSync(path.join(ROOT, 'swarm/runs', world, 'console.txt'), c + '\n'); return; } catch (err) { if (t > 60) throw err; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } };
const send = async lines => { for (let i = 0; i < lines.length; i += 500) { con(lines.slice(i, i + 500).join('\n')); await sleep(220); } };
const hold = async (b, on) => { for (let x = b[0]; x <= b[2]; x += 128) for (let z = b[1]; z <= b[3]; z += 128) con(`forceload ${on ? 'add' : 'remove'} ${x} ${z} ${Math.min(b[2], x + 127)} ${Math.min(b[3], z + 127)}`); await sleep(on ? 2500 : 100); };
const runs = cells => { // neighbours of one kind in one command
    const by = new Map(), out = [];
    for (const [x, y, z, s] of cells) { const k = `${x},${y},${s}`; if (!by.has(k)) by.set(k, []); by.get(k).push(z); }
    for (const [k, zs] of by) { const [x, y, ...s] = k.split(','), b = s.join(','); zs.sort((a, c) => a - c); for (let i = 0; i < zs.length;) { let j = i; while (zs[j + 1] === zs[j] + 1) j++; out.push(j > i ? `fill ${x} ${y} ${zs[i]} ${x} ${y} ${zs[j]} ${b}` : `setblock ${x} ${y} ${zs[i]} ${b}`); i = j + 1; } }
    return out;
};
const tint = list => { const out = []; for (const [x, z, y0, y1, b] of list) out.push(`fillbiome ${x} ${y0} ${z} ${x + 3} ${y1} ${z + 3} ${b}`); return out; };
const LOOSE = /torch|lantern|candle|grass$|fern|flower|bush|tulip|daisy|bluet|poppy|dandelion|allium|orchid|cornflower|petals|litter|vine|carpet|sapling|snow$|roots|fungus|mushroom$|cactus|campfire|fire$|lava|water|azalea$|lily|sugar_cane|bud|cluster/;

if (has('--undo')) {
    const old = read(file('island.json'));
    if (!old) { log('DONE: nothing to take back'); process.exit(0); }
    await hold(old.box, true);
    const order = s => (s === 'air' ? 0 : LOOSE.test(s) ? 2 : 1);
    const cells = old.cells.map(c => [c[0], c[1], c[2], old.names[c[3]]]);
    await send(runs(cells.filter(c => /^lava|^water/.test(old.names[0]) && false)));
    cells.sort((a, b) => a[1] - b[1]);
    const solid = cells.filter(c => order(c[3]) === 1), open = cells.filter(c => /^(air|water)(\[|$)/.test(c[3])).reverse(), plants = cells.filter(c => order(c[3]) === 2 && !/^water/.test(c[3]));
    for (const list of [solid, open, plants, solid.filter(c => /^(sand|gravel|red_sand|clay)/.test(c[3])), open.filter(c => /^water/.test(c[3])), plants]) { await send(runs(list)); await sleep(600); } // water from the top down, or the sand above falls into the gap
    await send(runs(cells.filter(c => c[3].startsWith('grass_block')))); // it had turned to dirt under the new hills
    await send(tint(old.biomes));
    await sleep(800);
    con(`kill @e[type=item,x=${old.box[0]},y=0,z=${old.box[1]},dx=${old.box[2] - old.box[0]},dy=250,dz=${old.box[3] - old.box[1]}]`);
    await hold(old.box, false);
    log(`DONE: the land is as it was, ${cells.length} blocks put back`);
    process.exit(0);
}


const spec = read(file('spec.json')), place = read(file('place.json')), nb = read(file('box.json')), M = 48;
if (fs.existsSync(file('island.json')) && !has('--dry')) { // made anew: first the old one goes
    const { execFileSync } = await import('child_process');
    execFileSync(process.execPath, [fileURLToPath(import.meta.url), world, where, '--undo'], { stdio: 'ignore' });
    await sleep(800);
}
const size = Math.min(310, Math.max(nb.x1 - nb.x0, nb.z1 - nb.z0) + 1 + 2 * M), x0 = ((nb.x0 + nb.x1) >> 1) - (size >> 1), z0 = ((nb.z0 + nb.z1) >> 1) - (size >> 1), done = !!spec.done || has('--all');
const eye = need('mineflayer').createBot({ host: '127.0.0.1', port: +arg('--port', 55951), username: `surveyor${process.pid % 10000}`, auth: 'offline', version: '1.21.6', viewDistance: 12, checkTimeoutInterval: 180000 });
eye.on('error', e => log(e.message));
await new Promise((ok, no) => { eye.once('spawn', ok); eye.once('end', no); });
eye.physicsEnabled = false;
con(`gamemode spectator ${eye.username}`);
await sleep(800);
const goTo = async (x, z) => { con(`tp ${eye.username} ${x} 150 ${z}`); for (let t = 0; t < 100 && Math.hypot(eye.entity.position.x - x, eye.entity.position.z - z) > 3; t++) await sleep(100); };
const land = await Land.read(eye, x0, z0, size, goTo), first = Land.load(registry, file('land')), at = (x, y, z) => land.name(x0 + x, y, z0 + z), map = survey((a, b, c) => land.name(a, b, c), x0, z0, size, (a, b, c) => land.biome(a, b, c)), I = (x, z) => x * size + z, N = size * size, inside = (x, z) => x > 1 && z > 1 && x < size - 2 && z < size - 2;
let seed = Math.abs(x0 * 31 + z0) + 1; const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }, pick = l => l[Math.floor(rand() * l.length)];
const nodes = new Map(), noise = (x, z, step, k) => { const a = Math.floor(x / step), b = Math.floor(z / step), e = t => t * t * (3 - 2 * t), u = e(x / step - a), v = e(z / step - b), n = (p, q) => { const i = `${k}${p},${q}`; if (!nodes.has(i)) nodes.set(i, rand()); return nodes.get(i); }; return (n(a, b) * (1 - u) + n(a + 1, b) * u) * (1 - v) + (n(a, b + 1) * (1 - u) + n(a + 1, b + 1) * u) * v; };
const away = mark => { // how far every column is from the marked ones, round and not square
    const d = new Float32Array(N).fill(999); for (let i = 0; i < N; i++) if (mark[i]) d[i] = 0;
    const go = (x, z, l) => { const i = I(x, z); for (const [a, b, c] of l) { const p = x + a, q = z + b; if (p >= 0 && q >= 0 && p < size && q < size && d[I(p, q)] + c < d[i]) d[i] = d[I(p, q)] + c; } }, s = 1.41;
    for (let x = 0; x < size; x++) for (let z = 0; z < size; z++) go(x, z, [[-1, 0, 1], [0, -1, 1], [-1, -1, s], [-1, 1, s]]);
    for (let x = size - 1; x >= 0; x--) for (let z = size - 1; z >= 0; z--) go(x, z, [[1, 0, 1], [0, 1, 1], [1, 1, s], [1, -1, s]]);
    return d;
};

// ---- what is there: water, slab, houses, neighbours
const WET = /^(water|seagrass|tall_seagrass|kelp|kelp_plant|bubble_column|.*coral.*|sea_pickle)$/, EARTH = /^(grass_block|dirt|coarse_dirt|rooted_dirt|podzol|moss_block|mud|sand|red_sand|gravel|stone|andesite|diorite|granite|clay|sandstone|red_sandstone|tuff|calcite|terracotta|snow_block|mycelium)$/;
const others = (arg('--taken') ? read(arg('--taken')) || [] : []).filter(b => !(b.x0 === nb.x0 && b.z0 === nb.z0)), theirs = new Uint8Array(N), built = new Uint8Array(N), slab = new Uint8Array(N), wet = new Uint8Array(N), afloat = new Uint8Array(N), levels = new Map();
for (const b of others) for (let x = Math.max(0, b.x0 - 3 - x0); x <= Math.min(size - 1, b.x1 + 3 - x0); x++) for (let z = Math.max(0, b.z0 - 3 - z0); z <= Math.min(size - 1, b.z1 + 3 - z0); z++) theirs[I(x, z)] = 1;
for (let x = 0; x < size; x++) for (let z = 0; z < size; z++) if (map.water[I(x, z)]) levels.set(map.h[I(x, z)], (levels.get(map.h[I(x, z)]) || 0) + 1);
const L = [...levels].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 62;
for (let x = 0; x < size; x++) for (let z = 0; z < size; z++) {
    const i = I(x, z), g = map.h[i], X = x0 + x, Z = z0 + z;
    let b = !map.water[i] && !EARTH.test(map.top[i] || '');
    for (let y = g + 1; y <= g + 14 && !b; y++) if (made(at(x, y, z))) b = true;
    wet[i] = map.water[i] && g === L ? 1 : 0;
    built[i] = b ? 1 : 0;
    if (b && map.water[i]) afloat[i] = 1;
    const own = X >= nb.x0 - 1 && X <= nb.x1 + 1 && Z >= nb.z0 - 1 && Z <= nb.z1 + 1;
    if (own && !map.water[i] && g <= L + 2 && WET.test(first.name(X, L, Z) || '') && !theirs[i]) slab[i] = 1;
}
const count = slab.reduce((a, b) => a + b, 0);
if (count < 60) { log(`DONE: ${spec.name} stands on real land already, only ${count} columns were laid over water`); eye.quit(); await sleep(300); process.exit(0); }
const dS = away(slab), dB = away(built), dF = away(afloat), far = away(Uint8Array.from(wet, (w, i) => (!w && !slab[i] && (dS[i] > 14 || theirs[i]) ? 1 : 0)));

// ---- the new coast: it reaches out here and gives way there, and never closes a strait
const ground = new Uint8Array(N), fresh = new Uint8Array(N);
for (let x = 2; x < size - 2; x++) for (let z = 2; z < size - 2; z++) {
    const i = I(x, z), wide = noise(x, z, 27, 'a') * 0.62 + noise(x, z, 11, 'b') * 0.28 + noise(x, z, 4, 'c') * 0.1, t = Math.max(0, Math.min(1, (wide - 0.24) / 0.52));
    ground[i] = wet[i] ? 0 : 1;
    if (wet[i] && !theirs[i] && !built[i] && dF[i] > 5 && dS[i] <= Math.min(1.5 + 33 * t ** 1.3, (far[i] - 5) * 0.9)) ground[i] = fresh[i] = 1;
}
// bays only where the open water comes up to the old edge, so that no ditch follows the square
const dO = away(Uint8Array.from(wet, (w, i) => (w && !ground[i] ? 1 : 0)));
if (done) for (let x = 2; x < size - 2; x++) for (let z = 2; z < size - 2; z++) { const i = I(x, z); if (slab[i] && !built[i] && dB[i] > 4 && dO[i] <= 11 * (1 - noise(x, z, 13, 'y')) ** 1.3 - 1.5) ground[i] = 0; }
// no single blocks and no one-wide slits
for (let t = 0; t < 3; t++) { const was = Uint8Array.from(ground); for (let x = 2; x < size - 2; x++) for (let z = 2; z < size - 2; z++) { const i = I(x, z); let n = 0; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) n += was[I(x + a, z + b)]; if (fresh[i] && was[i] && n < 4) { ground[i] = fresh[i] = 0; } else if (wet[i] && !was[i] && n > 5 && !theirs[i] && !built[i] && dF[i] > 5 && dS[i] < 36) ground[i] = fresh[i] = 1; } }
const sea = Uint8Array.from(ground, g => (g ? 0 : 1)), dC = away(sea), dL = away(ground);

// ---- heights: flat at the beach, then dunes and hills, level where something stands, gentle up to the land next to it
const mine = new Uint8Array(N), h = new Float32Array(N), beach = (x, z) => 1.2 + 6.5 * noise(x, z, 17, 's') ** 1.7;
for (let x = 2; x < size - 2; x++) for (let z = 2; z < size - 2; z++) {
    const i = I(x, z);
    h[i] = map.h[i];
    if (!ground[i] || theirs[i]) continue;
    if (!fresh[i] && !(done && !built[i] && dB[i] > 2 && !map.water[i] && !map.tree[i] && (slab[i] || dS[i] < 11))) continue;
    mine[i] = 1;
    if (fresh[i] || slab[i]) h[i] = L + Math.min(6, Math.max(0, dC[i] - beach(x, z)) / 2.6, Math.max(0, dB[i] - 2) / 2.2) * Math.max(0, noise(x, z, 19, 'h') * 1.5 - 0.42);
}
for (let t = 0; t < 40; t++) for (const dir_ of [1, -1]) for (let k = 0; k < N; k++) {
    const i = dir_ > 0 ? k : N - 1 - k; if (!mine[i]) continue;
    const x = Math.floor(i / size), z = i % size; let low = 999, high = -999;
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const j = I(x + a, z + b); if (!ground[j]) continue; low = Math.min(low, h[j]); high = Math.max(high, h[j]); }
    if (high - 0.75 > h[i] && dC[i] > 1.5) h[i] = high - 0.75; // the cut edge of a hill becomes a slope
    if (low + 0.75 < h[i]) h[i] = low + 0.75;
}
const put = new Map(), K = (x, y, z) => `${x0 + x},${y},${z0 + z}`, set = (x, y, z, s) => put.set(K(x, y, z), s), look = (x, y, z) => (put.has(K(x, y, z)) ? put.get(K(x, y, z)).replace(/\[.*/, '') : at(x, y, z) || 'air');
const SAND = Object.keys(map.biomes).some(b => /badlands/.test(b)) ? ['red_sand', 'red_sandstone'] : ['sand', 'sandstone'], floorOf = (x, z) => { let y = L; while (y > 41 && (!at(x, y, z) || WET.test(at(x, y, z)) || ((slab[I(x, z)]) && y > L - 4))) y--; return y; };
let laid = 0, bays = 0, shallow = 0; const green = [];
for (let x = 2; x < size - 2; x++) for (let z = 2; z < size - 2; z++) {
    const i = I(x, z);
    if (theirs[i]) continue;
    if (mine[i]) {
        const y = Math.round(h[i]), was = fresh[i] ? floorOf(x, z) : map.h[i], sandy = dC[i] <= beach(x, z) + (rand() - 0.5) && y <= L + 1, patch = noise(x, z, 6, 'p'), skin = sandy ? (patch > 0.8 ? 'gravel' : SAND[0]) : !fresh[i] && !slab[i] ? map.top[i] : patch > 0.87 && dC[i] < 12 ? 'coarse_dirt' : 'grass_block', under = sandy ? SAND[1] : 'dirt';
        for (let u = y + 1; u <= Math.max(was, L) + 2; u++) if (at(x, u, z)) set(x, u, z, 'air');
        for (let u = was + 1; u < y; u++) set(x, u, z, u < y - 3 ? 'stone' : under);
        if (was === y - 1 || at(x, was, z) === 'grass_block' && was < y) set(x, was, z, under);
        if (at(x, y, z) !== skin) set(x, y, z, skin);
        if (!sandy) green.push([x, y, z]);
        laid++;
    } else if (!ground[i] && !built[i] && dL[i] < 15 && (wet[i] || slab[i])) {
        const floor = floorOf(x, z), goal = Math.round(L - 0.6 - dL[i] * (0.45 + noise(x, z, 23, 'd') * 0.5) - noise(x, z, 5, 'e') * 1.2), top = Math.min(L - 1, Math.max(floor, goal)), carved = slab[i];
        if (carved) { bays++; for (let u = L + 3; u > L; u--) if (at(x, u, z)) set(x, u, z, 'air'); for (let u = L; u > top; u--) if (at(x, u, z) !== 'water') set(x, u, z, 'water'); }
        if (top > floor || carved) { if (dL[i] < 3 && afloat[i]) continue; for (let u = floor + 1; u < top; u++) set(x, u, z, u < top - 2 ? 'stone' : SAND[1]); set(x, top, z, noise(x, z, 6, 'g') > 0.72 ? 'gravel' : noise(x, z, 7, 'k') > 0.82 ? 'clay' : SAND[0]); shallow++; if (top < L - 1 && rand() < 0.16) set(x, top + 1, z, 'seagrass'); }
    }
}
// ---- rocks at the water, reeds, grass, flowers
let rocks = 0;
for (let t = 0; t < 1500 && rocks < Math.max(4, count / 700); t++) {
    const x = 6 + Math.floor(rand() * (size - 12)), z = 6 + Math.floor(rand() * (size - 12)), i = I(x, z);
    if (theirs[i] || dB[i] < 6 || (ground[i] ? !mine[i] || dC[i] > 4 : dL[i] > 5 || !(dS[i] < 36)) || noise(x, z, 15, 'r') < 0.45) continue;
    const r = 1 + rand() * 1.7, base = ground[i] ? Math.round(h[i]) : L - 1; rocks++;
    for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) for (let c = -2; c <= 3; c++) if (Math.hypot(a, b, c * 1.25) <= r + (rand() - 0.5) * 0.7 && inside(x + a, z + b) && !built[I(x + a, z + b)] && !theirs[I(x + a, z + b)]) set(x + a, base + c, z + b, pick(['stone', 'andesite', 'andesite', 'cobblestone', 'mossy_cobblestone', 'tuff']));
}
for (const [x, y, z] of green) { if (look(x, y + 1, z) !== 'air' || look(x, y, z) !== 'grass_block') continue; const lush = noise(x, z, 9, 'f'); if (rand() < 0.1 + lush * 0.25) set(x, y + 1, z, rand() < 0.12 + (lush > 0.7 ? 0.2 : 0) ? pick(['poppy', 'dandelion', 'cornflower', 'oxeye_daisy', 'azure_bluet', 'allium']) : rand() < 0.1 ? 'fern' : 'short_grass'); }
for (let x = 3; x < size - 3; x++) for (let z = 3; z < size - 3; z++) { const i = I(x, z); if (!mine[i] || dC[i] > 1.1 || Math.round(h[i]) !== L || noise(x, z, 8, 'q') < 0.66 || rand() < 0.45 || look(x, L + 1, z) !== 'air' || ![[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, b]) => look(x + a, L, z + b) === 'water') || !/sand$|dirt|grass_block/.test(look(x, L, z))) continue; for (let u = 1; u <= 1 + Math.floor(rand() * 3); u++) set(x, L + u, z, 'sugar_cane'); }
// ---- trees, the game grows them itself
const HOME = [[/jungle|bamboo/, ['jungle_tree', 'jungle_bush', 'fancy_oak']], [/cherry/, ['cherry', 'birch']], [/taiga|snow|grove|frozen/, ['spruce', 'pine']], [/savanna|desert|badlands/, ['acacia', 'acacia', 'acacia', 'azalea_tree', 'fancy_oak']], [/./, ['oak', 'fancy_oak', 'birch', 'cherry', 'azalea_tree']]], home = Object.entries(map.biomes).filter(([b]) => !/river|ocean|beach/.test(b)).sort((a, b) => b[1] - a[1])[0]?.[0] || 'plains', kinds = HOME.find(([re]) => re.test(home))[1], spots = [], standing = [];
for (let x = 0; x < size; x++) for (let z = 0; z < size; z++) if (map.tree[I(x, z)] === 1) standing.push([x, z]);
for (let t = 0; t < green.length * 2; t++) { const [x, y, z] = pick(green), i = I(x, z); if (dC[i] < 4 || dB[i] < 7 || noise(x, z, 20, 't') < 0.3 || look(x, y, z) !== 'grass_block' || [...spots, ...standing].some(p => Math.hypot(p[0] - x, p[1] - z) < 5 + noise(x, z, 12, 'u') * 6)) continue; spots.push([x, z, y]); }

const state = id => { if (!id) return 'air'; const b = Block.fromStateId(id, 0), q = Object.entries(b.getProperties()); return b.name + (q.length ? `[${q.map(e => e.join('=')).join(',')}]` : ''); };
const names = [], code = new Map(), cells = [], work = [[], [], [], []];
for (const [k, s] of put) {
    const [x, y, z] = k.split(',').map(Number), b = state(land.at(x, y, z));
    if (b === s || (b.startsWith('grass_block') && s === 'grass_block')) continue;
    if (!code.has(b)) { code.set(b, names.length); names.push(b); }
    cells.push([x, y, z, code.get(b)]);
    work[s === 'air' ? 0 : s === 'water' ? 2 : LOOSE.test(s) && s !== 'grass_block' ? 3 : 1].push([x, y, z, s]);
}
for (const w of work) w.sort((a, b) => a[1] - b[1]); for (const k of [0, 2]) work[k].reverse(); // from the sea floor up, so that no sand falls
const box = [x0, z0, x0 + size - 1, z0 + size - 1], text = `${laid} columns of coast and hills, ${bays} of bay, ${shallow} of shallows, ${rocks} rocks, ${spots.length} trees`;
if (has('--look')) { const w = [...put].map(([k, s]) => { const [x, y, z] = k.split(',').map(Number); return { pos: { x, y, z }, block: s }; }); land.picture(file('island_plan.json'), w); }
if (has('--dry')) { log(`DONE: plan only. ${text}, ${cells.length} blocks, water at ${L}`); eye.quit(); await sleep(300); process.exit(0); }
fs.writeFileSync(file('island.json'), JSON.stringify({ box, names, cells, biomes: [] }));
await hold(box, true);
const lift = async () => { for (let t = 0; t < 8; t++) { for (const tag of ['dirt', 'sand', 'base_stone_overworld']) con(`execute as @e[x=${x0},y=${L - 2},z=${z0},dx=${size},dy=14,dz=${size},type=!minecraft:item] at @s if block ~ ~0.2 ~ #minecraft:${tag} run tp @s ~ ~1 ~`); await sleep(60); } }; // nobody gets buried by a new hill
for (const w of work) for (const l = runs(w); l.length;) { await send(l.splice(0, 1500)); await lift(); }
await sleep(1500);
await send(spots.map(([x, z, y]) => `setblock ${x0 + x} ${y + 1} ${z0 + z} air\nplace feature minecraft:${pick(kinds)} ${x0 + x} ${y + 1} ${z0 + z}`));
await sleep(2500);
con(`kill @e[type=item,x=${x0},y=0,z=${z0},dx=${size},dy=250,dz=${size}]`);
// the trees belong to the way back as well
const now = await Land.read(eye, x0, z0, size, goTo); let good = 0, total = 0;
const miss = work[1].filter(([x, y, z, s]) => (now.name(x, y, z) || 'air') !== s.replace(/\[.*/, '') && !/log$|leaves/.test(now.name(x, y, z) || ''));
if (miss.length) await send(runs(miss));
for (const w of work) for (const [x, y, z, s] of w) { total++; if ((now.name(x, y, z) || 'air') === s.replace(/\[.*/, '')) good++; }
for (const [x, z, y] of spots) for (let a = -8; a <= 8; a++) for (let b = -8; b <= 8; b++) for (let c = 0; c < 18; c++) { const X = x0 + x + a, Z = z0 + z + b, Y = y + c, p = land.at(X, Y, Z); if (p === now.at(X, Y, Z) || put.has(`${X},${Y},${Z}`) || !/leaves|_log$|vine|dirt|bee_nest/.test(now.name(X, Y, Z) || '')) continue; const s = state(p); if (!code.has(s)) { code.set(s, names.length); names.push(s); } cells.push([X, Y, Z, code.get(s)]); put.set(`${X},${Y},${Z}`, 'tree'); }
fs.writeFileSync(file('island.json'), JSON.stringify({ box, names, cells, biomes: [] }));
await hold(box, false);
eye.quit();
log(`DONE: ${spec.name} is a real island now: ${text}. ${good} of ${total} blocks as planned${done ? '' : '. Its hills and bays come when the place is finished'}`);
await sleep(300);
process.exit(0);
