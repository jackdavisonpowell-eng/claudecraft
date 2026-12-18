// Digs a cave into the real land: a jagged mouth in the slope, a winding tunnel, a balcony high up in the wall of a huge hall,
// a ramp along the wall down to its floor, a lake with a waterfall, dripstone, moss, hanging lights.
// node tools/cavern.mjs <world> <dir> --at X Y Z [--face north|south|east|west] [--radius 56] [--emblem bat] [--taken f] [--dry] --port N | --undo
// <dir>/cave.json then lets tools/site.mjs, project.mjs and paths.mjs build a quarter down there.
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
const boxes = cells => { // cells [x, y, z, state] -> few fill commands: runs along z, then equal runs side by side in y
    const by = new Map(), out = [], runs = new Map();
    for (const [x, y, z, s] of cells) { const k = `${x}|${y}|${s}`; if (!by.has(k)) by.set(k, []); by.get(k).push(z); }
    for (const [k, zs] of by) { const [x, y, s] = k.split('|'); zs.sort((a, b) => a - b); for (let i = 0; i < zs.length;) { let j = i; while (zs[j + 1] === zs[j] + 1) j++; const q = `${x}|${zs[i]}|${zs[j]}|${s}`; if (!runs.has(q)) runs.set(q, []); runs.get(q).push(+y); i = j + 1; } }
    for (const [q, ys] of runs) { const [x, a, b, s] = q.split('|'); ys.sort((p, r) => p - r); for (let i = 0; i < ys.length;) { let j = i; while (ys[j + 1] === ys[j] + 1) j++; out.push([ys[i], `fill ${x} ${ys[i]} ${a} ${x} ${ys[j]} ${b} ${s}`]); i = j + 1; } }
    return out.sort((a, b) => a[0] - b[0]).map(o => o[1]);
};
if (has('--undo')) {
    const old = read(file('cavern.json'));
    if (!old) { log('DONE: there is no cave to fill'); process.exit(0); }
    await hold(old.box, true);
    const cells = old.cells.map(c => [c[0], c[1], c[2], old.names[c[3]]]), loose = s => /torch|lantern|grass$|fern|flower|vine|carpet|sapling|snow$|lichen|dripstone$|water|lava|rail|_sign|tulip|poppy|dandelion|bluet|daisy|cornflower|mushroom$|fire|door|ladder|button|lever/.test(s);
    await send(boxes(cells.filter(c => c[3] !== 'air' && !loose(c[3])))); await send(boxes(cells.filter(c => c[3] === 'air')).reverse()); await send(boxes(cells.filter(c => c[3] !== 'air' && loose(c[3]))));
    await sleep(800); await hold(old.box, false);
    fs.renameSync(file('cavern.json'), file('cavern.json.gone')); fs.rmSync(file('cave.json'), { force: true });
    log(`DONE: the mountain is whole again, ${cells.length} blocks put back`);
    process.exit(0);
}
const [px, py, pz] = arg('--at', null, 3).map(Number).map(Math.floor), R = Math.max(34, Math.min(64, +arg('--radius', 56)));
const eye = need('mineflayer').createBot({ host: '127.0.0.1', port: +arg('--port', 55951), username: `surveyor${process.pid % 10000}`, auth: 'offline', version: '1.21.6', viewDistance: 12, checkTimeoutInterval: 180000 });
eye.on('error', e => log(e.message));
await new Promise((ok, no) => { eye.once('spawn', ok); eye.once('end', no); });
eye.physicsEnabled = false;
con(`gamemode spectator ${eye.username}`);
await sleep(800);
const goTo = async (x, z) => { con(`tp ${eye.username} ${x} 150 ${z}`); for (let t = 0; t < 100 && Math.hypot(eye.entity.position.x - x, eye.entity.position.z - z) > 3; t++) await sleep(100); };
const WAYS = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] }, taken = arg('--taken') ? read(arg('--taken')) || [] : [];
let seed = Math.abs(px * 31 + pz) + 1; const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }, pick = l => l[Math.floor(rand() * l.length)];
const nodes = new Map(), noise = (x, z, step, k) => { const a = Math.floor(x / step), b = Math.floor(z / step), e = t => t * t * (3 - 2 * t), u = e(x / step - a), v = e(z / step - b), n = (p, q) => { const i = `${k}${p},${q}`; if (!nodes.has(i)) nodes.set(i, rand()); return nodes.get(i); }; return (n(a, b) * (1 - u) + n(a + 1, b) * u) * (1 - v) + (n(a, b + 1) * (1 - u) + n(a + 1, b + 1) * u) * v; };

// ---- which way into the mountain: where they look, or where the land rises most
let face = arg('--face');
if (!WAYS[face]) {
    const near = await Land.read(eye, px - 48, pz - 48, 96, goTo), m = survey((a, b, c) => near.name(a, b, c), near.x0, near.z0, 96, () => 'plains');
    face = Object.entries(WAYS).map(([n, [a, b]]) => { let s = 0; for (let t = 4; t < 44; t++) for (const w of [-5, 0, 5]) s += m.h[(48 + a * t + b * w) * 96 + 48 + b * t + a * w]; return [s, n]; }).sort((p, q) => q[0] - p[0])[0][1];
}
const [dx, dz] = WAYS[face], LOWEST = -30, TUNNEL = 44, size = 2 * (R + 14) + TUNNEL + 30, half = size >> 1, shift = half - 26; // the mouth lies near one edge of the piece of land
const x0 = px + dx * shift - half, z0 = pz + dz * shift - half, land = await Land.read(eye, x0, z0, size, goTo, { low: LOWEST, x0: 0, z0: 0, size: 0, roof: [], top: 999 });
const map = survey((a, b, c) => land.name(a, b, c), x0, z0, size, () => 'plains'), I = (x, z) => x * size + z, N = size * size;
// along and across the way in, seen from the player
const lane = (x, z) => [(x0 + x - px) * dx + (z0 + z - pz) * dz, (x0 + x - px) * (dz ? 1 : 0) + (z0 + z - pz) * (dx ? 1 : 0)];
const high = (a, w) => { const X = px + dx * a + (dz ? w : 0) - x0, Z = pz + dz * a + (dx ? w : 0) - z0; return X >= 0 && Z >= 0 && X < size && Z < size ? map.h[I(X, Z)] : 0; };
let mouth = 6; for (let a = 2; a < 40; a++) if ((high(a + 4, -4) + high(a + 4, 0) + high(a + 4, 4)) / 3 > py + 9) { mouth = a; break; }
const sway = a => Math.sin((a - mouth) / TUNNEL * Math.PI * 1.6) * 6 * Math.min(1, Math.max(0, a - mouth) / 12), end = mouth + TUNNEL, hallA = end + R - 8, sill = py - 1, ledge = sill - 15, F = Math.max(LOWEST + 8, ledge - 31), wall = (x, z) => { const [a, w] = lane(x, z), t = Math.atan2(w, a - hallA); return R * (0.93 + 0.1 * Math.sin(3 * t + seedT) + 0.06 * Math.sin(7 * t + 2 * seedT)); }, seedT = (Math.abs(px + pz) % 63) / 10;

// ---- floor and roof of every column, tunnel and hall
const tf = new Float32Array(N).fill(NaN), tr = new Float32Array(N), hf = new Float32Array(N).fill(NaN), hr = new Float32Array(N), ramp = new Uint8Array(N), lakeAt = new Uint8Array(N);
const turn0 = Math.PI, drop = ledge - F, RAMP = 6.5; // the balcony lies at the angle pi (towards the mouth), the ramp runs from there along the wall
for (let x = 1; x < size - 1; x++) for (let z = 1; z < size - 1; z++) {
    const i = I(x, z), [a, w] = lane(x, z);
    if (a > mouth - 9 && a < end + 10) {
        const t = Math.max(0, Math.min(1, (a - mouth) / TUNNEL)), wide = (t < 0.35 ? 14 - 17 * t : 8 + 5 * Math.max(0, t - 0.6)) + (noise(x, z, 5, 'w') - 0.5) * 3.4, tall = (t < 0.35 ? 18 - 20 * t : 11) + (noise(x, z, 6, 't') - 0.5) * 3, off = Math.abs(w - sway(a)) / wide;
        if (off < 1) { tf[i] = sill - Math.max(0, a - mouth) / TUNNEL * 15 + 2.2 * off ** 4; tr[i] = tf[i] + tall * Math.sqrt(1 - off * off) + 0.5; }
    }
    const r = Math.hypot(a - hallA, w), Rw = wall(x, z);
    if (r < Rw) {
        const t = r / Rw, base = F + (noise(x, z, 24, 'f') - 0.5) * 5 + (noise(x, z, 9, 'g') - 0.5) * 1.6 + Math.max(0, t - 0.86) * 14;
        let ang = Math.atan2(w, a - hallA) - turn0; while (ang < -0.16) ang += 2 * Math.PI;
        const way = ang < 0.16 ? 0 : (ang - 0.16) * (Rw - RAMP / 2), y = ledge - way * 0.5;
        hf[i] = base;
        if (Rw - r < RAMP + (way < 3 ? 4 : 0) && y > base && ang < 2 * Math.PI - 0.3) { hf[i] = y; ramp[i] = 1; }
        hr[i] = F + 13 + 34 * Math.sqrt(Math.max(0, 1 - t ** 2.6)) + (noise(x, z, 13, 'r') - 0.5) * 7;
        if (ramp[i]) hr[i] = Math.max(hr[i], y + 7);
        hr[i] = Math.min(hr[i], map.h[i] - 8);
        // the lake lies opposite the balcony
        if (Math.hypot((a - hallA - R * 0.62) / 13, w / 19) + (noise(x, z, 6, 'l') - 0.5) * 0.3 < 1 && !ramp[i] && t < 0.93) lakeAt[i] = 1;
    }
}
const lakeY = Math.round(F - 1), put = new Map(), K = (x, y, z) => (x * size + z) * 400 + y + 60, air = new Set(), name = (x, y, z) => land.name(x0 + x, y, z0 + z);
for (let x = 1; x < size - 1; x++) for (let z = 1; z < size - 1; z++) {
    const i = I(x, z);
    for (const [f, r] of [[tf, tr], [hf, hr]]) if (!Number.isNaN(f[i])) for (let y = (f === hf && lakeAt[i] ? lakeY - 3 : Math.floor(f[i])) + 1; y <= Math.floor(r[i]); y++) air.add(K(x, y, z));
}
const isAir = (x, y, z) => air.has(K(x, y, z)), ROCK = [['stone', 'stone', 'tuff', 'andesite'], ['deepslate', 'cobbled_deepslate', 'tuff', 'deepslate'], ['blackstone', 'deepslate', 'basalt[axis=y]', 'tuff']], rock = (x, y, z) => { const n = noise(x + y * 0.7, z - y * 0.5, 11, 'k'), l = ROCK[n < 0.42 ? 0 : n < 0.72 ? 1 : 2]; return l[Math.floor(noise(x - y, z + y, 3, 'm') * 3.99)]; };
const at = (x, y, z) => { const p = put.get(K(x, y, z)); return p ? p[3] : name(x, y, z) || 'air'; }, set = (x, y, z, s) => put.set(K(x, y, z), [x, y, z, s]);
for (const k of air) { const y = k % 400 - 60, c = Math.floor(k / 400), x = Math.floor(c / size), z = c % size; if (name(x, y, z)) set(x, y, z, 'air'); }
// ---- the skin of the rock: no water, lava or sand comes through, and every wall is worth looking at
const floors = [], ceil = [], walls = [];
for (const k of air) {
    const y = k % 400 - 60, c = Math.floor(k / 400), x = Math.floor(c / size), z = c % size, out = y > map.h[I(x, z)];
    for (const [a, b, d] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        const X = x + a, Y = y + b, Z = z + d;
        if (isAir(X, Y, Z) || X < 1 || Z < 1 || X >= size - 1 || Z >= size - 1) continue;
        const n = name(X, Y, Z), under = Y <= map.h[I(X, Z)] - 1;
        if (b === -1) { if (!out || under) floors.push([X, Y, Z]); } else if (under && b === 1) ceil.push([X, Y, Z]); else if (under) walls.push([X, Y, Z, a, d]);
        if (!under && n !== 'water' && n !== 'lava') continue;
        if (b === -1 || !n || n === 'water' || n === 'lava' || /sand|gravel|dirt|grass|stone|slate|tuff|ore|andesite|granite|diorite|calcite/.test(n)) set(X, Y, Z, rock(X, Y, Z));
        if (b && (!name(X, Y + b, Z) || /water|lava|sand$|gravel/.test(name(X, Y + b, Z) || '')) && !isAir(X, Y + b, Z) && under) set(X, Y + b, Z, rock(X, Y + b, Z));
    }
}
// ---- the ground: moss and gravel, steps of half a block on the way down, the lake
for (const [x, y, z] of floors) {
    const i = I(x, z);
    if (lakeAt[i] && y <= lakeY) { set(x, y, z, noise(x, z, 5, 'b') > 0.6 ? 'clay' : 'gravel'); continue; }
    const tunnel = !Number.isNaN(tf[i]) && Math.abs(y - tf[i]) < 2, h = tunnel ? tf[i] : hf[i], moss = noise(x, z, 12, 'o');
    if ((tunnel || ramp[i]) && h - Math.floor(h) >= 0.5 && at(x, y + 1, z) === 'air') { set(x, y, z, 'cobbled_deepslate'); set(x, y + 1, z, 'cobbled_deepslate_slab[type=bottom]'); } else set(x, y, z, tunnel || ramp[i] ? pick(['cobbled_deepslate', 'cobbled_deepslate', 'deepslate', 'tuff', 'gravel']) : moss > 0.6 ? 'moss_block' : moss > 0.5 ? pick(['moss_block', 'stone', 'mossy_cobblestone']) : moss < 0.2 ? pick(['gravel', 'tuff', 'stone']) : pick(['stone', 'andesite', 'stone', 'tuff']));
    if (!tunnel && !ramp[i] && moss > 0.58 && rand() < 0.16 && at(x, y + 1, z) === 'air') set(x, y + 1, z, pick(['moss_carpet', 'moss_carpet', 'fern', 'short_grass', 'azalea', 'flowering_azalea']));
}
for (let i = 0; i < N; i++) if (lakeAt[i]) { const x = Math.floor(i / size), z = i % size; for (let y = lakeY - 2; y <= lakeY; y++) if (isAir(x, y, z)) set(x, y, z, 'water'); for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const j = I(x + a, z + b); if (!lakeAt[j] && !Number.isNaN(hf[j])) for (let y = lakeY - 2; y <= lakeY; y++) if (isAir(x + a, y, z + b) || !name(x + a, y, z + b)) set(x + a, y, z + b, 'mossy_cobblestone'); } }
// ---- dripstone: from the roof everywhere, from the ground only along the walls, so the middle is free for a city
const spike = (x, y, z, up, r, len) => { for (let a = -5; a <= 5; a++) for (let b = -5; b <= 5; b++) { const d = Math.hypot(a, b); if (d > r) continue; const n = Math.round(len * (1 - d / (r + 0.4)) ** 1.5 + rand() * 1.4); for (let k = -2; k < n; k++) if (k < 0 ? isAir(x + a, y + k * up, z + b) : isAir(x + a, y + k * up, z + b) && at(x + a, y + k * up, z + b) === 'air') set(x + a, y + k * up, z + b, rand() < 0.5 ? 'dripstone_block' : rock(x + a, y + k, z + b)); if (!a && !b && isAir(x, y + n * up, z) && at(x, y + n * up, z) === 'air') set(x, y + n * up, z, `pointed_dripstone[vertical_direction=${up > 0 ? 'up' : 'down'},thickness=tip]`); } };
const roofs = ceil.filter(([x, , z]) => !Number.isNaN(hf[I(x, z)])); let drips = 0, lights = 0;
for (let t = 0; t < R * 1.5 && roofs.length; t++) { const [x, y, z] = pick(roofs), r = 0.8 + rand() ** 2 * 3.6; spike(x, y - 1, z, -1, r, 3 + r * 3.4); drips++; }
for (let t = 0; t < 1200 && drips < R * 2.1; t++) { const [x, y, z] = pick(floors), i = I(x, z); if (Number.isNaN(hf[i]) || ramp[i] || lakeAt[i] || Math.abs(y - hf[i]) > 2) continue; const [a, w] = lane(x, z), q = Math.hypot(a - hallA, w) / wall(x, z); if (q < 0.83 || q > 0.97) continue; const r = 0.8 + rand() * 1.9; if ([-4, 0, 4].some(u => [-4, 0, 4].some(v => ramp[I(x + u, z + v)]))) continue; spike(x, y + 1, z, 1, r, 2 + r * 3); drips++; }
// ---- light: berries on vines, glowing growth on the walls, hanging lanterns along the tunnel and the ramp
for (let t = 0; t < 3000 && lights < R * 2.3 && ceil.length; t++) { const [x, y, z] = pick(ceil), tunnel = Number.isNaN(hf[I(x, z)]); if (at(x, y - 1, z) !== 'air' || /air|water/.test(at(x, y, z)) || y > map.h[I(x, z)] - 3) continue; lights++; if (rand() < 0.3 && !tunnel) { for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (rand() < 0.6 && !isAir(x + a, y, z + b)) set(x + a, y, z + b, 'shroomlight'); continue; } const n = 1 + Math.floor(rand() * (tunnel ? 3 : 8)); set(x, y, z, 'moss_block'); for (let k = 1; k <= n; k++) { if (at(x, y - k, z) !== 'air') break; set(x, y - k, z, k === n || at(x, y - k - 1, z) !== 'air' ? 'cave_vines[berries=true]' : `cave_vines_plant[berries=${rand() < 0.6}]`); } }
const SIDE = { '1,0': 'east', '-1,0': 'west', '0,1': 'south', '0,-1': 'north' };
for (const [x, y, z, a, d] of walls) if (noise(x + y, z - y, 7, 'i') > 0.72 && rand() < 0.3 && at(x - a, y, z - d) === 'air' && !/air|water|slab|dripstone$/.test(at(x, y, z))) set(x - a, y, z - d, `glow_lichen[${SIDE[`${a},${d}`]}=true]`);
let posts = 0; const lampAt = [];
for (const [x, y, z] of floors) { const i = I(x, z), tunnel = !Number.isNaN(tf[i]) && Math.abs(y - tf[i]) < 2; if (!tunnel && !ramp[i]) continue; const [a, w] = lane(x, z), edge = tunnel ? Math.abs(w - sway(a)) > 5.4 && Math.abs(w - sway(a)) < 6.6 : wall(x, z) - Math.hypot(a - hallA, w) > RAMP - 1; if (!edge || lampAt.some(p => Math.hypot(p[0] - x, p[1] - z) < 8) || at(x, y + 1, z) !== 'air' || at(x, y + 2, z) !== 'air') continue; lampAt.push([x, z]); set(x, y, z, 'polished_blackstone_bricks'); set(x, y + 1, z, 'polished_blackstone_brick_wall'); set(x, y + 2, z, 'soul_lantern[hanging=false]'); posts++; }
// a rail of wall where the ramp falls off
for (const [x, y, z] of floors) { const i = I(x, z); if (!ramp[i] || /wall|brick/.test(at(x, y, z)) || at(x, y + 1, z) !== 'air' || hf[i] - F < 3) continue; const [a, w] = lane(x, z); if (wall(x, z) - Math.hypot(a - hallA, w) > RAMP - 1.1 && Math.hypot(a - hallA, w) < wall(x, z) && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([u, v]) => { const j = I(x + u, z + v); return !Number.isNaN(hf[j]) && hf[j] < hf[i] - 2; })) set(x, y + 1, z, 'cobbled_deepslate_wall'); }
// ---- the waterfall: out of the wall behind the lake
let fall = null;
for (let a = Math.round(hallA + R * 1.1); a > hallA && !fall; a--) { const X = px + dx * a - x0, Z = pz + dz * a - z0; if (X < 3 || Z < 3 || X > size - 4 || Z > size - 4 || !ramp[I(X, Z)] && !isAir(X, lakeY + 12, Z)) continue; if (isAir(X, lakeY + 12, Z)) fall = [X, Z]; }
if (fall) for (let w = -2; w <= 2; w++) { const X = fall[0] + (dz ? w : 0), Z = fall[1] + (dx ? w : 0); let a = 0; while (isAir(X + dx * a, lakeY + 12, Z + dz * a) && a < 6) a++; const u = X + dx * a, v = Z + dz * a; set(u, lakeY + 12, v, 'water'); set(u, lakeY + 11, v, 'mossy_cobblestone'); set(u, lakeY + 13, v, 'mossy_cobblestone'); set(u + dx, lakeY + 12, v + dz, 'mossy_cobblestone'); }
// ---- the mouth: teeth of black rock, and the sign above it
const rim = []; for (let x = 2; x < size - 2; x++) for (let z = 2; z < size - 2; z++) { const i = I(x, z), [a] = lane(x, z); if (Number.isNaN(tf[i]) || a < mouth || a > mouth + 8) continue; const y = Math.floor(tr[i]) + 1; if (y < map.h[i] - 1 && y > tf[i] + 7) rim.push([x, y, z]); }
for (let t = 0; t < 26 && rim.length; t++) { const [x, y, z] = pick(rim), n = 2 + Math.floor(rand() * 6); for (let k = 0; k < n; k++) for (const [a, b] of k < n * 0.5 ? [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]] : [[0, 0]]) if (isAir(x + a, y - 1 - k, z + b)) set(x + a, y - 1 - k, z + b, pick(['blackstone', 'polished_blackstone', 'basalt[axis=y]'])); }
let sign = '';
if (arg('--emblem') === 'bat') {
    const BAT = ['...........#...#...........', '...........##.##...........', '..##.......#####.......##..', '.####......#####......####.', '########.#########.########', '###########################', '###########################', '.####.###.#######.###.####.', '..##...#...#####...#...##..', '............###............', '.............#.............'], H = BAT.length + 4, top = Math.max(...[-6, 0, 6].map(w => { const X = px + dx * (mouth + 2) + (dz ? w : 0) - x0, Z = pz + dz * (mouth + 2) + (dx ? w : 0) - z0; return Number.isNaN(tr[I(X, Z)]) ? 0 : tr[I(X, Z)]; })), y0 = Math.round(Math.max(top, sill + 17)) + 2;
    // the front of the sign stands just outside the rock, whatever the slope does behind it
    let a0 = mouth; while (a0 < mouth + 26 && high(a0, 0) < y0 + H / 2) a0++;
    for (let w = -17; w <= 17; w++) for (let y = 0; y < H; y++) {
        const e = Math.hypot(w / 17.4, (y - (H - 1) / 2) / (H / 2 + 0.4)); if (e > 1) continue;
        const X = px + dx * (a0 - 1) + (dz ? w : 0) - x0, Z = pz + dz * (a0 - 1) + (dx ? w : 0) - z0, bat = BAT[BAT.length - 1 - (y - 2)]?.[w + 13] === '#';
        set(X, y0 + y, Z, e > 0.9 ? 'polished_blackstone' : bat ? 'black_concrete' : 'ochre_froglight[axis=y]');
        for (let k = 1; k < 24; k++) { const u = X + dx * k, v = Z + dz * k; if (u < 1 || v < 1 || u >= size - 1 || v >= size - 1 || (name(u, y0 + y, v) && !isAir(u, y0 + y, v)) || isAir(u, y0 + y, v)) break; set(u, y0 + y, v, k < 2 ? 'polished_blackstone' : rock(u, y0 + y, v)); }
        for (let k = 1; k < 9; k++) { const u = X - dx * k, v = Z - dz * k; if (name(u, y0 + y, v)) set(u, y0 + y, v, 'air'); } // nothing in front of it
    }
    for (let w = -21; w <= 21; w++) for (let y = -3; y < H + 4; y++) for (let k = -7; k <= 4; k++) { const X = px + dx * (a0 - 1 + k) + (dz ? w : 0) - x0, Z = pz + dz * (a0 - 1 + k) + (dx ? w : 0) - z0; if (X > 0 && Z > 0 && X < size && Z < size && at(X, y0 + y, Z) === 'lava') set(X, y0 + y, Z, k < 0 ? 'air' : rock(X, y0 + y, Z)); } // no lava runs over it
    sign = ', a glowing bat above the mouth';
}
// ---- write
const state = id => { if (!id) return 'air'; const b = Block.fromStateId(id, 0), q = Object.entries(b.getProperties()); return b.name + (q.length ? `[${q.map(e => e.join('=')).join(',')}]` : ''); };
const names = [], code = new Map(), cells = [], work = [[], [], []], TENDER = /lantern|lichen|vines|dripstone\[|carpet|fern|grass$|azalea$|_wall$|slab|water/;
for (const [x, y, z, s] of put.values()) { const b = state(land.at(x0 + x, y, z0 + z)); if (b === s) continue; if (!code.has(b)) { code.set(b, names.length); names.push(b); } cells.push([x0 + x, y, z0 + z, code.get(b)]); work[s === 'air' ? 1 : TENDER.test(s) ? 2 : 0].push([x0 + x, y, z0 + z, s]); }
const roof = Array(N).fill(0); for (let i = 0; i < N; i++) if (!Number.isNaN(hf[i])) roof[i] = Math.floor(hr[i]) - 4;
let foot = null; for (let x = 1; x < size - 1; x++) for (let z = 1; z < size - 1; z++) if (ramp[I(x, z)] && (!foot || hf[I(x, z)] < foot[2])) foot = [x0 + x, z0 + z, hf[I(x, z)]];
const free = Array(N).fill(0); let room = 0; for (let x = 1; x < size - 1; x++) for (let z = 1; z < size - 1; z++) { const i = I(x, z), [a, w] = lane(x, z), q = Math.hypot(a - hallA, w); if (!Number.isNaN(hf[i]) && !ramp[i] && !lakeAt[i] && wall(x, z) - q > RAMP + 2.5) { free[i] = 1; room++; } }
const box = [x0, z0, x0 + size - 1, z0 + size - 1], C = [px + dx * hallA, pz + dz * hallA], text = `mouth at ${px + dx * mouth} ${py} ${pz + dz * mouth} facing ${Object.keys(WAYS).find(n => WAYS[n][0] === -dx && WAYS[n][1] === -dz)}, a hall ${2 * R} wide and ${Math.round(Math.max(...hr) - F)} high with its floor at ${F}, middle at ${C.join(', ')}, balcony at height ${ledge}, ${drips} dripstones, ${lights + posts} lights${sign}`;
fs.writeFileSync(file('cave.json'), JSON.stringify({ low: LOWEST, x0, z0, size, roof, free, top: F + 6, floor: F, middle: C, radius: R, foot, balcony: [px + dx * end, ledge, pz + dz * end], mouth: [px + dx * mouth, py, pz + dz * mouth], face }));
if (has('--look')) { // the hall from above without its roof, and the mountain from outside
    const list = [...put.values()].map(([x, y, z, s]) => ({ X: x, Z: z, pos: { x: x0 + x, y, z: z0 + z }, block: s.replace(/\[.*/, '') }));
    land.picture(file('outside.json'), list);
    const lid = (x, z) => (roof[I(x, z)] ? roof[I(x, z)] - 3 : !Number.isNaN(tf[I(x, z)]) ? Math.floor(tf[I(x, z)]) + 3 : F + 34), cut = new Land(registry, x0, z0, size, Uint16Array.from(land.ids), land.biomes, land.low);
    for (let x = 0; x < size; x++) for (let z = 0; z < size; z++) for (let y = lid(x, z) + 1; y < 319; y++) cut.ids[(x * size + z) * cut.tall + y - cut.low] = 0;
    cut.picture(file('inside.json'), list.filter(w => w.pos.y <= lid(w.X, w.Z)));
}
if (has('--dry')) { log(`DONE: plan only. ${text}, ${cells.length} blocks, room for ${room} columns of city`); eye.quit(); await sleep(300); process.exit(0); }
fs.writeFileSync(file('cavern.json'), JSON.stringify({ box, names, cells }));
await hold(box, true);
await send(boxes(work[0])); await send(boxes(work[1]).reverse()); await sleep(800); await send(boxes(work[2].sort((a, b) => a[1] - b[1])));
for (let t = 0; t < 12; t++) con(`summon bat ${C[0] + Math.round((rand() - 0.5) * R)} ${F + 18} ${C[1] + Math.round((rand() - 0.5) * R)} {PersistenceRequired:1b}`);
await sleep(1500);
const now = await Land.read(eye, x0, z0, size, goTo, { low: LOWEST, x0: 0, z0: 0, size: 0, roof: [], top: 999 }); let good = 0; const miss = [];
for (const w of work) for (const c of w) if ((now.name(c[0], c[1], c[2]) || 'air') === c[3].replace(/\[.*/, '')) good++; else miss.push(c);
await send(boxes(miss.filter(c => !TENDER.test(c[3]))));
con(`kill @e[type=item,x=${x0},y=-60,z=${z0},dx=${size},dy=300,dz=${size}]`);
await hold(box, false);
eye.quit();
log(`DONE: ${text}. ${good} of ${cells.length} blocks as planned`);
await sleep(300);
process.exit(0);
