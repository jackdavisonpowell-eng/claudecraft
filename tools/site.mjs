// Finds a place on the real land for every building of a quarter, the way a builder walks over a site: level spots, dry,
// each at its own height, close enough to be one place. node tools/site.mjs <world> <dir with spec.json> --at X Z --taken f --port N
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { Land } from '../mindcraft/src/agent/building/land.js';
import { survey } from '../mindcraft/src/agent/building/town.js';
import { made } from '../mindcraft/src/agent/building/blend.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), need = createRequire(path.join(ROOT, 'mindcraft/package.json'));
const has = k => process.argv.includes(k), arg = (k, d, n = 1) => (has(k) ? (n === 1 ? process.argv[process.argv.indexOf(k) + 1] : process.argv.slice(process.argv.indexOf(k) + 1, process.argv.indexOf(k) + 1 + n)) : d);
const [world, where] = process.argv.slice(2), dir = path.resolve(where), t0 = Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)), file = f => path.join(dir, f);
const log = m => { const line = `[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`; console.log(line); fs.appendFileSync(file('log.txt'), line + '\n'); };
const con = c => { for (let t = 0; ; t++) try { fs.appendFileSync(path.join(ROOT, 'swarm/runs', world, 'console.txt'), c + '\n'); return; } catch (err) { if (t > 60) throw err; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } };
const cave = fs.existsSync(file('cave.json')) ? JSON.parse(fs.readFileSync(file('cave.json'), 'utf8')) : null; // a hall under the ground: its floor is all the land there is
const spec = JSON.parse(fs.readFileSync(file('spec.json'), 'utf8')), [px, pz] = arg('--at', [0, 0], 2).map(Number), taken = has('--taken') ? JSON.parse(fs.readFileSync(arg('--taken'), 'utf8')) : [], RIM = 34, SPAN = 320;
const eye = need('mineflayer').createBot({ host: '127.0.0.1', port: +arg('--port', 55951), username: `surveyor${process.pid % 10000}`, auth: 'offline', version: '1.21.6', viewDistance: 12, checkTimeoutInterval: 180000 });
eye.on('error', e => log(e.message));
await new Promise((ok, no) => { eye.once('spawn', ok); eye.once('end', no); });
eye.physicsEnabled = false;
con(`gamemode spectator ${eye.username}`);
await sleep(800);
const goTo = async (x, z) => { con(`tp ${eye.username} ${x} 150 ${z}`); for (let t = 0; t < 100 && Math.hypot(eye.entity.position.x - x, eye.entity.position.z - z) > 3; t++) await sleep(100); };

// hosts carry their machine with them; small scenes come last, between the buildings
const hosts = spec.parts.filter(p => !p.machine).map(p => ({ p, w: p.size[0], d: p.size[2], small: p.size[0] * p.size[2] < 260, rides: spec.parts.filter(m => m.machine && m.at[0] >= p.at[0] && m.at[1] >= p.at[1] && m.at[0] < p.at[0] + p.size[0] && m.at[1] < p.at[1] + p.size[2]).map(m => ({ m, dx: m.at[0] - p.at[0], dz: m.at[1] - p.at[1] })) })).sort((a, b) => a.small - b.small || b.w * b.d - a.w * a.d);

function settle(land) {
    const S = land.size, x0 = land.x0, z0 = land.z0, map = survey((a, b, c) => land.name(a, b, c), x0, z0, S, () => 'plains', cave ? cave.low + 1 : 30), I = (x, z) => x * S + z, no = new Uint8Array(S * S), room = (x, z) => { const a = x0 + x - cave.x0, b = z0 + z - cave.z0, i = a * cave.size + b; return a >= 0 && b >= 0 && a < cave.size && b < cave.size && cave.free[i] ? cave.roof[i] : 0; };
    if (cave) for (let x = 0; x < S; x++) for (let z = 0; z < S; z++) if (!room(x, z)) no[I(x, z)] = 1;
    for (let x = 0; x < S; x++) for (let z = 0; z < S; z++) { const i = I(x, z), g = map.h[i]; if (!map.top[i] || /dirt_path|farmland/.test(map.top[i]) || (!cave && !map.water[i] && [1, 2, 3, 5, 8].some(u => made(land.name(x0 + x, g + u, z0 + z))))) no[i] = 1; }
    if (!cave) for (const t of taken) for (let x = Math.max(0, t.x0 - 5 - x0); x <= Math.min(S - 1, t.x1 + 5 - x0); x++) for (let z = Math.max(0, t.z0 - 5 - z0); z <= Math.min(S - 1, t.z1 + 5 - z0); z++) no[I(x, z)] = 1;
    // sums, so that a footprint is judged at once
    const sum = f => { const s = new Float64Array((S + 1) * (S + 1)); for (let x = 0; x < S; x++) for (let z = 0; z < S; z++) s[(x + 1) * (S + 1) + z + 1] = f(I(x, z)) + s[x * (S + 1) + z + 1] + s[(x + 1) * (S + 1) + z] - s[x * (S + 1) + z]; return (x, z, w, d) => s[(x + w) * (S + 1) + z + d] - s[x * (S + 1) + z + d] - s[(x + w) * (S + 1) + z] + s[x * (S + 1) + z]; };
    const bad = sum(i => no[i]), wet = sum(i => map.water[i]), hs = sum(i => map.h[i]), h2 = sum(i => map.h[i] * map.h[i]), rough = (x, z, w, d) => { const n = w * d, m = hs(x, z, w, d) / n; return Math.sqrt(Math.max(0, h2(x, z, w, d) / n - m * m)); };
    // the heart: a wide piece of dry, calm and free land, not far from where they asked for it
    let heart = cave ? { q: 0, x: cave.middle[0] - x0, z: cave.middle[1] - z0 } : null;
    if (!cave) for (let x = RIM; x + 120 + RIM < S; x += 6) for (let z = RIM; z + 120 + RIM < S; z += 6) {
        const n = 14400, parts = [0, 40, 80].flatMap(a => [0, 40, 80].map(b => rough(x + a, z + b, 40, 40))), q = wet(x, z, 120, 120) / n * 60 + bad(x, z, 120, 120) / n * 70 + parts.reduce((a, b) => a + b, 0) / 9 * 2.2 + Math.hypot(x0 + x + 60 - px, z0 + z + 60 - pz) / 16;
        if (!heart || q < heart.q) heart = { q, x: x + 60, z: z + 60 };
    }
    if (!heart) return null;
    const placed = []; let cost = heart.q / 4;
    for (const b of hosts) {
        const want = cave ? '' : b.p.want || '', gap = cave ? (b.small ? 2 : 4) : b.small ? 4 : 7;
        let best = null;
        for (let x = RIM; x + b.w + RIM < S; x += b.small ? 1 : 2) for (let z = RIM; z + b.d + RIM < S; z += b.small ? 1 : 2) {
            const away = Math.hypot(x + b.w / 2 - heart.x, z + b.d / 2 - heart.z);
            if (away > 110 || [['x', x, b.w, 'w'], ['z', z, b.d, 'd']].some(([k, v, l, e]) => Math.max(v + l, ...placed.map(q => q[k] + q[e])) - Math.min(v, ...placed.map(q => q[k])) > 190) || bad(x, z, b.w, b.d) > (cave && !b.small ? b.w * b.d * 0.2 : 0) || placed.some(q => x < q.x + q.w + gap && q.x < x + b.w + gap && z < q.z + q.d + gap && q.z < z + b.d + gap)) continue;
            if (cave && room(x + (b.w >> 1), z + (b.d >> 1)) < map.h[I(x + (b.w >> 1), z + (b.d >> 1))] + b.p.size[1] + 1) continue;
            const n = b.w * b.d, w = wet(x, z, b.w, b.d) / n;
            if (w > (cave ? 0.5 : 0.06)) continue;
            const r = rough(x, z, b.w, b.d);
            let s = r * 5 + w * (cave ? 12 : 120) + away * 0.16 + (cave ? bad(x, z, b.w, b.d) / n * 30 : 0);
            if (r > (b.small ? 1.6 : 3.5)) s += (r - 1.6) * 12;
            if (placed.length) { const near = Math.min(...placed.map(q => Math.hypot(Math.max(q.x - x - b.w, x - q.x - q.w, 0), Math.max(q.z - z - b.d, z - q.z - q.d, 0)))); s += Math.max(0, near - 14) * 0.5; }
            if (want === 'shore') { const a = Math.max(0, x - 8), c = Math.max(0, z - 8), l = wet(a, c, Math.min(S - a, b.w + 16), Math.min(S - c, b.d + 16)); s += l > 20 ? -7 : 3; }
            if (want === 'hill') s -= Math.max(-4, Math.min(8, hs(x, z, b.w, b.d) / n - map.h[I(heart.x, heart.z)])) * 0.9;
            if (!best || s < best.s) best = { s, x, z, w: b.w, d: b.d, r };
        }
        if (!best) { if (b.small || (cave && placed.length > 2)) continue; return { cost: 999, miss: b.p.name }; }
        const levels = [];
        for (let x = 0; x < b.w; x++) for (let z = 0; z < b.d; z++) if (!map.water[I(best.x + x, best.z + z)]) levels.push(map.h[I(best.x + x, best.z + z)]);
        levels.sort((p, q) => p - q);
        placed.push({ ...best, b, y: levels[Math.floor(levels.length * 0.45)] });
        cost += best.s * (b.small ? 0.2 : 1) / hosts.length * 4;
    }
    return { placed, cost, x0, z0 };
}

let best = null;
for (const [a, b] of cave ? [[0, 0]] : [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
    const cx = cave ? cave.middle[0] : Math.round(px + a * 210), cz = cave ? cave.middle[1] : Math.round(pz + b * 210), span = cave ? 2 * cave.radius + 60 : SPAN, land = await Land.read(eye, cx - (span >> 1), cz - (span >> 1), span, goTo, cave), r = settle(land);
    if (!r?.placed) { log(`around ${cx}, ${cz}: no room${r?.miss ? ` for ${r.miss}` : ''}`); continue; }
    r.cost += Math.hypot(a, b) * 6;
    log(`around ${cx}, ${cz}: fits, ${r.cost.toFixed(1)}, steepest footprint ${Math.max(...r.placed.map(q => q.r)).toFixed(1)}`);
    if (!best || r.cost < best.cost) best = r;
    if (best.cost < 20) break;
}
if (!best) { log('no room found'); eye.quit(); await sleep(300); process.exit(2); }
const P = best.placed, X0 = best.x0 + Math.min(...P.map(q => q.x)), Z0 = best.z0 + Math.min(...P.map(q => q.z)), X1 = best.x0 + Math.max(...P.map(q => q.x + q.w)) - 1, Z1 = best.z0 + Math.max(...P.map(q => q.z + q.d)) - 1, size = Math.max(X1 - X0, Z1 - Z0) + 1 + 2 * RIM, ys = P.map(q => q.y).sort((a, b) => a - b), keep = new Set();
for (const q of P) { const p = q.b.p; keep.add(p); p.at = [best.x0 + q.x - X0, best.z0 + q.z - Z0]; p.base = q.y; for (const { m, dx, dz } of q.b.rides) { keep.add(m); m.at = [p.at[0] + dx, p.at[1] + dz]; m.base = q.y; } }
spec.parts = spec.parts.filter(p => keep.has(p)).map(p => p);
const land = await Land.read(eye, X0 - RIM, Z0 - RIM, size, goTo, cave);
eye.quit();
land.save(file('land'));
const put = (f, v) => fs.writeFileSync(file(f), JSON.stringify(v, null, 1));
put('spec.json', spec);
put('place.json', { x: X0, z: Z0, y: ys[ys.length >> 1], rim: RIM, wild: true, own: true, soft: true, near: cave ? [] : taken.filter(t => t.x1 >= X0 - RIM && t.x0 <= X1 + RIM && t.z1 >= Z0 - RIM && t.z0 <= Z1 + RIM) });
put('box.json', { x0: X0 - 4, x1: X1 + 4, z0: Z0 - 4, z1: Z1 + 4 });
for (const q of P) log(`  ${q.b.p.name}: ${best.x0 + q.x} ${q.y} ${best.z0 + q.z}, uneven by ${q.r.toFixed(1)}`);
log(`SITE: ${spec.name} at ${X0} ${ys[ys.length >> 1]} ${Z0}, ${P.length} of ${hosts.length} placed, heights ${ys[0]} to ${ys.at(-1)}`);
await sleep(300);
process.exit(0);
