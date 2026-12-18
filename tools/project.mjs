// Build anything that was ordered: a place made of parts, each drawn by its own helper (building/artist.js), all built by a crew.
// Usage: node tools/project.mjs <world> <dir> --port N --at x z --together a,b,c [--taken f] [--draw]
//   <dir>/spec.json = { name, style, water: [[x1,z1,x2,z2]], parts: [{ name, what, size: [w,h,d], at: [x,z], y?, front?, star? }] }, coordinates of its own from 0
//   "ground": "lawn" in the spec levels the whole rectangle and leaves it clean; without it only the ground under the parts is touched and the wild land comes up to the walls
//   "ground": "own": every part finds its own spot and height on the real land (tools/site.mjs), and roads join them in the end (tools/paths.mjs)
//   "sea": true looks for open water and lays no earth at all; a part with "y": N over 3 floats N blocks over the ground and the land below it stays as it is
//   "spot": [x, z] in the spec is where the middle of the place has to be, no nicer land is looked for; "look": false leaves out the last look
//   --turn "part" 90|180|270   the same thing, turned clockwise;   --change "part" "how"   draw one part again; --remove   give the land back; --draw   stop after the drawings
import fs from 'fs';
import path from 'path';
import { execFile, execFileSync } from 'child_process';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { draw } from '../mindcraft/src/agent/building/artist.js';
import { shapes } from '../mindcraft/src/agent/building/shapes.js';
import { Land } from '../mindcraft/src/agent/building/land.js';
import { survey, fellTrees } from '../mindcraft/src/agent/building/town.js';
import { Site } from '../mindcraft/src/agent/building/crew.js';
import { mending } from '../mindcraft/src/agent/building/mend.js';
import { machineOf } from '../mindcraft/src/agent/building/machines/index.js';
import { shape, soften, trees, earthwork, regrow, enclosed, distances, made, isYard, paving, drape } from '../mindcraft/src/agent/building/blend.js';
import { faults, review } from '../mindcraft/src/agent/building/review.js';
import { Board } from '../mindcraft/src/agent/building/together.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), MC = path.join(ROOT, 'mindcraft');
const need = createRequire(path.join(MC, 'package.json')), mineflayer = need('mineflayer'), Vec3 = need('vec3'), data = need('minecraft-data')('1.21.6'), registry = need('prismarine-registry')('1.21.6');
const has = k => process.argv.includes(k), arg = (k, d, n = 1) => (has(k) ? (n === 1 ? process.argv[process.argv.indexOf(k) + 1] : process.argv.slice(process.argv.indexOf(k) + 1, process.argv.indexOf(k) + 1 + n)) : d);
const [world, where] = process.argv.slice(2), dir = path.resolve(where), t0 = Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms));
const log = m => { const line = `[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`; console.log(line); fs.appendFileSync(path.join(dir, 'log.txt'), line + '\n'); };
const con = c => { // the server does nothing at all, and says nothing, when a fill is larger than 32768 blocks
    const f = c.match(/^fill (-?\d+) (-?\d+) (-?\d+) (-?\d+) (-?\d+) (-?\d+) (.+)$/);
    if (f) {
        const a = [1, 2, 3].map(k => Math.min(+f[k], +f[k + 3])), b = [1, 2, 3].map(k => Math.max(+f[k], +f[k + 3])), n = a.map((v, k) => b[k] - v + 1);
        if (n[0] * n[1] * n[2] > 32768) { const k = n.indexOf(Math.max(...n)), half = a[k] + (n[k] >> 1), b1 = [...b], a2 = [...a]; b1[k] = half - 1; a2[k] = half; con(`fill ${a.join(' ')} ${b1.join(' ')} ${f[7]}`); con(`fill ${a2.join(' ')} ${b.join(' ')} ${f[7]}`); return; }
    }
    // the server takes this file away several times a second, and others write to it too
    for (let t = 0; ; t++) try { fs.appendFileSync(path.join(ROOT, 'swarm/runs', world, 'console.txt'), c + '\n'); return; } catch (err) { if (t > 60) throw err; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); }
};
const file = f => path.join(dir, f), load = f => (fs.existsSync(file(f)) ? JSON.parse(fs.readFileSync(file(f), 'utf8')) : null), keep = (f, v) => fs.writeFileSync(file(f), JSON.stringify(v, null, 1));
const slug = t => t.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
const ITEM = { wall_torch: 'torch', soul_wall_torch: 'soul_torch', wheat: 'wheat_seeds', carrots: 'carrot', potatoes: 'potato' };
const isBlock = b => b === 'water' || b === 'lava' || (!!data.blocksByName[b] && !!data.itemsByName[ITEM[b] || b.replace('wall_banner', 'banner')]);

// a step that is a tool of its own
const step = (tool, ...more) => { try { execFileSync(process.execPath, [path.join(ROOT, 'tools', tool), world, dir, '--port', String(arg('--port', 55951)), ...more], { windowsHide: true, stdio: 'ignore', maxBuffer: 1 << 26 }); return true; } catch (err) { log(`${tool}: ${err.message.slice(0, 200)}`); return false; } }, takenArg = has('--taken') ? ['--taken', arg('--taken')] : [];
if (has('--remove') && !has('--draw')) { if (fs.existsSync(file('paths.json'))) step('paths.mjs', '--undo'); if (fs.existsSync(file('island.json'))) step('island.mjs', '--undo'); if (fs.existsSync(file('cavern.json')) && !load('place.json')) { step('cavern.mjs', '--undo'); log('DONE: the cave is gone'); process.exit(0); } }
if (load('spec.json').ground === 'own' && !load('place.json') && !step('site.mjs', '--at', ...arg('--at', [0, 0], 2).map(String), ...takenArg)) { log('no room found'); process.exit(2); }
const spec = load('spec.json'), parts = spec.parts.map((p, i) => ({ y: 0, ...p, id: `${i + 1}_${slug(p.name)}` })), works = new Map(parts.filter(p => p.machine).map(p => [p, machineOf(p)]));
for (const [p, m] of works) p.size = m.size;
let place = load('place.json');
const CAVE = load('cave.json'), SEABORN = !!spec.sea, SKY = parts.every(p => p.y > 3);
const W = Math.max(...parts.map(p => p.at[0] + p.size[0]), ...(spec.water || []).map(b => b[2] + 1)), D = Math.max(...parts.map(p => p.at[1] + p.size[2]), ...(spec.water || []).map(b => b[3] + 1)), RIM = place ? place.rim || 10 : spec.ground === 'lawn' ? 10 : spec.sea || parts.every(p => p.y > 3) ? 16 : 34, WILD = place ? !!place.wild : spec.ground !== 'lawn', size = Math.max(W, D) + 2 * RIM;

// neighbours may not stand on cliffs to each other: the closer, the more alike their heights
const level_ = groups => {
    const gap = (a, b) => Math.min(...a.flatMap(p => b.map(q => Math.hypot(Math.max(0, q.at[0] - p.at[0] - p.size[0], p.at[0] - q.at[0] - q.size[0]), Math.max(0, q.at[1] - p.at[1] - p.size[2], p.at[1] - q.at[1] - q.size[2])))));
    for (let t = 0; t < 60; t++) for (const [i, a] of groups.entries()) for (const b of groups.slice(i + 1)) { const most = 1 + gap(a, b) * 0.42, over = Math.abs(a.base - b.base) - most; if (over > 0) { const s = Math.sign(a.base - b.base) * over / 2; a.base -= s; b.base += s; } }
    for (const g of groups) g.base = Math.round(g.base);
};
const grouped = () => {
    const groups = [];
    for (const p of parts) if (!isYard(p, parts) && !(p.y > 3)) { // what touches stays on one level
        const mine = groups.filter(g => g.some(q => p.at[0] <= q.at[0] + q.size[0] + 1 && q.at[0] <= p.at[0] + p.size[0] + 1 && p.at[1] <= q.at[1] + q.size[2] + 1 && q.at[1] <= p.at[1] + p.size[2] + 1));
        for (const g of mine) groups.splice(groups.indexOf(g), 1);
        groups.push([...mine.flat(), p]);
    }
    return groups;
};
// ---- where it goes
let land;
async function surveyor() { // somebody who only looks
    const eye = mineflayer.createBot({ host: arg('--host', '127.0.0.1'), port: +arg('--port', 55951), username: `surveyor${process.pid % 10000}`, auth: 'offline', version: '1.21.6', viewDistance: 12, checkTimeoutInterval: 180000 });
    eye.on('error', e => log(e.message));
    await new Promise((ok, no) => { eye.once('spawn', ok); eye.once('end', no); });
    eye.physicsEnabled = false;
    con(`gamemode spectator ${eye.username}`);
    await sleep(800);
    return { eye, goTo: async (x, z) => { con(`tp ${eye.username} ${x} 150 ${z}`); for (let t = 0; t < 100 && Math.hypot(eye.entity.position.x - x, eye.entity.position.z - z) > 3; t++) await sleep(100); } };
}
// --soften: a finished place keeps its buildings, the land around them is shaped again, softly and over a longer distance
if (has('--soften') && place) {
    const self = (...more) => execFileSync(process.execPath, [fileURLToPath(import.meta.url), world, dir, '--port', String(arg('--port', 55951)), ...(has('--together') ? ['--together', arg('--together')] : []), ...takenArg, ...more], { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'], maxBuffer: 1 << 26 });
    if (SEABORN || SKY || CAVE || fs.existsSync(file('island.json'))) { log('DONE: there is no land around this place that could be shaped'); process.exit(0); }
    if (!place.soft) {
        self('--dump'); // how it is meant to stand now
        if (fs.existsSync(file('paths.json'))) step('paths.mjs', '--undo');
        if (!works.size && parts.some(p => Number.isFinite(p.base))) { // neighbours on cliffs to each other move up or down; a place with machines stays
            const groups = grouped().filter(g => g.every(p => Number.isFinite(p.base)));
            for (const g of groups) g.base = g[0].base;
            level_(groups);
            for (const g of groups) { if (g.base !== g[0].base) log(`${g.map(p => p.name).join(', ')}: from ${g[0].base} to ${g.base}`); for (const p of g) spec.parts[parts.indexOf(p)].base = g.base; }
            fs.copyFileSync(file('spec.json'), file('hard-spec.json'));
            keep('spec.json', spec);
        }
        for (const f of ['land.bin', 'land.json', 'place.json']) fs.copyFileSync(file(f), file(`hard-${f}`));
        const far = 34, size2 = Math.max(W, D) + 2 * far, was = Land.load(registry, file('land')), { eye, goTo } = await surveyor(), now = await Land.read(eye, place.x - far, place.z - far, size2, goTo), taken = has('--taken') ? JSON.parse(fs.readFileSync(arg('--taken'), 'utf8')) : [];
        eye.quit();
        for (let x = 0; x < was.size; x++) for (let z = 0; z < was.size; z++) { const a = was.x0 + x - now.x0, b = was.z0 + z - now.z0; if (a >= 0 && b >= 0 && a < size2 && b < size2) for (let y = now.low; y < now.low + now.tall; y++) now.ids[(a * size2 + b) * now.tall + y - now.low] = was.at(was.x0 + x, y, was.z0 + z); } // what was there before the first stone
        now.save(file('land'));
        const me = load('box.json'), same = t => me && t.x0 === me.x0 && t.z0 === me.z0 && t.x1 === me.x1 && t.z1 === me.z1;
        keep('place.json', { ...place, rim: far, wild: true, soft: true, near: taken.filter(t => !same(t) && t.x1 >= now.x0 && t.x0 <= now.x0 + size2 && t.z1 >= now.z0 && t.z0 <= now.z0 + size2) });
    }
    self('--reshape');
    process.exit(0);
}
if (place) land = Land.load(registry, file('land'));
else {
    const SPOT = Array.isArray(spec.spot) && spec.spot.length === 2 && spec.spot.every(Number.isFinite) ? spec.spot.map(Math.round) : null, [px, pz] = SPOT || arg('--at', [0, 0], 2).map(Number), taken = has('--taken') ? JSON.parse(fs.readFileSync(arg('--taken'), 'utf8')) : [];
    // a spot Claude picked that is taken: look within 130 blocks of it instead of giving up
    const wider = () => { if (!SPOT) return; log(`no room right at ${px}, ${pz}: looking within 130 blocks of it`); const s = load('spec.json'); delete s.spot; keep('spec.json', s); const a = process.argv.slice(2), k = a.indexOf('--at'); if (k >= 0) a.splice(k + 1, 2, String(px), String(pz)); else a.push('--at', String(px), String(pz)); try { execFileSync(process.execPath, [process.argv[1], ...a], { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'], maxBuffer: 1 << 26 }); process.exit(0); } catch (e) { process.exit(e.status ?? 2); } };
    const { eye, goTo } = await surveyor();
    const look = async (cx, cz, span) => { const big = await Land.read(eye, cx - (span >> 1), cz - (span >> 1), span, goTo); return { big, m: survey((a, b, c) => big.name(a, b, c), big.x0, big.z0, span, (a, b, c) => big.biome(a, b, c)) }; };
    let best = null;
    // ---- the natural way: the arrangement stays, but every building takes the land as it finds it. Near beats flat, water is no land
    const NATURAL = WILD && !SEABORN && !SKY, groups = [];
    if (NATURAL) {
        groups.push(...grouped());
        for (const [a, b] of SPOT ? [[0, 0]] : [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const S = 288, { big, m } = await look(px + a * 130, pz + b * 130, S), T = S + 1, sum = f => { const s = new Float64Array(T * T); for (let x = 0; x < S; x++) for (let z = 0; z < S; z++) s[(x + 1) * T + z + 1] = f(x * S + z, x, z) + s[x * T + z + 1] + s[(x + 1) * T + z] - s[x * T + z]; return (x, z, w, d) => s[(x + w) * T + z + d] - s[x * T + z + d] - s[(x + w) * T + z] + s[x * T + z]; };
            const no = new Uint8Array(S * S); for (const t of taken) for (let x = Math.max(0, t.x0 - 3 - big.x0); x <= Math.min(S - 1, t.x1 + 3 - big.x0); x++) for (let z = Math.max(0, t.z0 - 3 - big.z0); z <= Math.min(S - 1, t.z1 + 3 - big.z0); z++) no[x * S + z] = 1;
            const bad = sum((i, x, z) => (no[i] || !m.top[i] || /dirt_path|farmland/.test(m.top[i]) || (!m.water[i] && [1, 2, 3, 5, 8].some(u => made(big.name(big.x0 + x, m.h[i] + u, big.z0 + z)))) ? 1 : 0)), wet = sum(i => (m.water[i] ? (m.top[i] === 'lava' ? 0.25 : 1) : 0)), s1 = sum(i => m.h[i]), s2 = sum(i => m.h[i] * m.h[i]);
            for (let x = RIM; x + W + RIM < S; x += SPOT ? 1 : 2) for (let z = RIM; z + D + RIM < S; z += SPOT ? 1 : 2) {
                const X0 = big.x0 + x, Z0 = big.z0 + z, mid = Math.hypot(X0 + W / 2 - px, Z0 + D / 2 - pz), far = Math.hypot(Math.max(0, X0 - px, px - X0 - W), Math.max(0, Z0 - pz, pz - Z0 - D));
                if (SPOT ? mid > 14 : far > 130) continue;
                let score = SPOT ? mid : Math.abs(far - 6) / 4 + (far < 2 ? 2 : 0), ok = true, area = 0, rough = 0, water = 0;
                for (const g of groups) for (const p of g) { const [w, , d] = p.size, n = w * d, u = x + p.at[0], v = z + p.at[1]; if (bad(u, v, w, d) > n * 0.01) { ok = false; break; } const q = wet(u, v, w, d), k = s1(u, v, w, d) / n; area += n; water += q; rough += Math.sqrt(Math.max(0, s2(u, v, w, d) / n - k * k)) * n; if (q > n * (SPOT ? 0.9 : 0.15)) { ok = false; break; } }
                if (!ok || (!SPOT && water > area * 0.05)) continue;
                score += rough / area * 1.6 + water / area * 60;
                if (!best || score < best.score) best = { score, X0, Z0, mid: 0, rough: rough / area, wet: water / area, far };
            }
            if (best) break; // the first piece of land that has room, the closest one comes first
        }
        if (!best) { wider(); log(SPOT ? `no room found at ${px}, ${pz}: something stands there already` : 'no room found: all land within 130 blocks is water or built upon'); process.exit(2); }
        log(`place: ${Math.round(best.far)} blocks from them, slopes ${best.rough.toFixed(1)}, ${Math.round(best.wet * 100)}% wet`);
    }
    const span = Math.min(300, Math.max(208, W + D + 60)), rings = NATURAL ? [] : SPOT ? [[0, 0]] : [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], ...(SEABORN ? [[1, -1], [-1, 1], [2, 0], [-2, 0], [0, 2], [0, -2], [2, 2], [-2, -2], [2, -2], [-2, 2]] : [])], step = SPOT ? 1 : 4;
    for (const [a, b] of rings) {
        const { big, m } = await look(px + a * (span - 40), pz + b * (span - 40), span), h = (x, z) => m.h[x * span + z];
        for (let x = RIM; x + W + RIM < span; x += step) for (let z = RIM; z + D + RIM < span; z += step) {
            const X0 = big.x0 + x, Z0 = big.z0 + z, off = SPOT ? Math.max(Math.abs(X0 + (W >> 1) - px), Math.abs(Z0 + (D >> 1) - pz)) : 0;
            if (off > 6) continue; // where they point is where it goes: a few blocks aside to spare somebody's house, no more
            if (taken.some(t => t.x1 >= X0 - 4 && t.x0 <= X0 + W + 4 && t.z1 >= Z0 - 4 && t.z0 <= Z0 + D + 4)) continue;
            const hs = [];
            let wet = 0, odd = 0, shoal = 0;
            for (let i = 0; i <= W; i += Math.max(2, W >> 4)) for (let k = 0; k <= D; k += Math.max(2, D >> 4)) { const q = (x + i) * span + z + k; hs.push(h(x + i, z + k)); if (m.water[q]) wet++; if (SEABORN && !/^(water|kelp|kelp_plant|seagrass|tall_seagrass)$/.test(big.name(X0 + i, m.h[q] - 6, Z0 + k) || '')) shoal++; if (!m.top[q] || /dirt_path|farmland/.test(m.top[q]) || [1, 2, 3, 5, 8].some(u => made(big.name(X0 + i, m.h[q] + u, Z0 + k)))) odd++; }
            hs.sort((p, q) => p - q);
            const mid = hs[hs.length >> 1], rough = hs.reduce((s, v) => s + Math.abs(v - mid), 0) / hs.length, n = hs.length, far = Math.hypot(Math.max(0, X0 - px, px - X0 - W), Math.max(0, Z0 - pz, pz - Z0 - D));
            if (SPOT && odd > n * 0.02) continue;
            if (SEABORN && (wet < n * 0.97 || odd)) continue;
            const score = SPOT ? off : SEABORN ? (shoal / n) * 12 + Math.abs(far - 12) / 25 + (far < 5 ? 3 : 0) : SKY ? (odd / n) * 40 + Math.abs(far - 12) / 25 + (far < 5 ? 3 : 0) : rough * 1.5 + (wet / n) * (WILD ? 14 : 45) * (spec.water?.length ? 0.4 : 1) + (odd / n) * 40 + Math.abs(far - 12) / 25 + (far < 5 ? 3 : 0);
            if (!best || score < best.score) best = { score, X0, Z0, mid, big, rough, wet: wet / n };
        }
        if (best && best.score < 9) break;
    }
    if (!best) { wider(); log(`no room found${SPOT ? ` at ${px}, ${pz}: ${SEABORN ? 'that is not open water, or' : ''} something stands there already` : SEABORN ? ': no open water near here' : ''}`); process.exit(2); }
    const { big } = best;
    let x0 = best.X0 - RIM, z0 = best.Z0 - RIM;
    ({ big: land } = await look(x0 + (size >> 1), z0 + (size >> 1), size));
    x0 = land.x0; z0 = land.z0;
    void big;
    eye.quit();
    land.save(file('land'));
    place = { x: x0 + RIM, z: z0 + RIM, y: best.mid, rim: RIM, wild: WILD };
    if (WILD) { // the height that moves the least earth under the buildings, and the neighbours whose ground is not ours
        const m = survey((a, b, c) => land.name(a, b, c), x0, z0, size, () => 'plains'), hs = [];
        for (const p of parts) if (!isYard(p, parts)) for (let x = 0; x < p.size[0]; x++) for (let z = 0; z < p.size[2]; z++) { const i = (p.at[0] + x + RIM) * size + p.at[1] + z + RIM; if (m.top[i]) hs.push(m.h[i]); }
        if (hs.length) place.y = hs.sort((a, b) => a - b)[SKY ? hs.length - 1 : hs.length >> 1]; // what floats, floats over the highest hill
        if (NATURAL) { // every group at the height of its own piece of land
            for (const g of groups) { const hs = []; for (const p of g) for (let x = 0; x < p.size[0]; x++) for (let z = 0; z < p.size[2]; z++) { const i = (p.at[0] + x + RIM) * size + p.at[1] + z + RIM; if (m.top[i] && !m.water[i]) hs.push(m.h[i]); } hs.sort((a, b) => a - b); g.base = hs.length ? hs[Math.floor(hs.length * 0.45)] : place.y; }
            level_(groups);
            for (const g of groups) for (const p of g) { p.base = g.base; spec.parts[parts.indexOf(p)].base = g.base; }
            place.soft = true;
            place.own = groups.length > 1;
            place.roads = groups.length > 2 && !parts.some(p => isYard(p, parts));
            keep('spec.json', spec);
            log(`heights: ${groups.map(g => `${g[0].name} ${g[0].base}`).join(', ')}`);
        }
        place.near = taken.filter(t => t.x1 >= x0 && t.x0 <= x0 + size && t.z1 >= z0 && t.z0 <= z0 + size);
    }
    keep('place.json', place);
    keep('box.json', { x0: place.x - 4, x1: place.x + W + 4, z0: place.z - 4, z1: place.z + D + 4 });
}
log(`${spec.name}: ${W} x ${D} at ${place.x} ${place.y} ${place.z}, ${parts.length} parts`);

for (const p of parts) if (p.y > 3) p.y = Math.max(4, Math.min(p.y, 314 - place.y - p.size[1])); // higher up nobody could check it or take a picture

// ---- the ground: level inside, soft slopes around it, whole trees felled, basins dug
const map = survey((a, b, c) => land.name(a, b, c), land.x0, land.z0, size, (a, b, c) => land.biome(a, b, c), CAVE ? CAVE.low + 1 : 30), I = (x, z) => x * size + z, Y = place.y, DEEP = 5;
const pool = (x, z) => (spec.water || []).some(([x1, z1, x2, z2]) => x >= x1 && x <= x2 && z >= z1 && z <= z2);
const site = new Site({ log }), used = new Uint8Array(size * size), programs = new Map(), basin = new Set();
let ground = [];
const earth = (x, y, z, block, phase) => ground.push({ pos: new Vec3(place.x + x, y, place.z + z), block, phase });
// over natural water only a thin slab, and in a place that is mostly water only where something stands: foundations down to the sea floor were out of reach
let sea = 0;
for (let x = 0; x < W; x++) for (let z = 0; z < D; z++) if (map.water[I(x + RIM, z + RIM)]) sea++;
const stands = (x, z) => sea < W * D * 0.35 || parts.some(p => x >= p.at[0] - 1 && x <= p.at[0] + p.size[0] && z >= p.at[1] - 1 && z <= p.at[1] + p.size[2]), open = new Set();
if (!WILD) for (let x = -RIM; x < size - RIM; x++) for (let z = -RIM; z < size - RIM; z++) {
    const i = I(x + RIM, z + RIM), was = map.h[i], out = Math.max(-x, x - W + 1, -z, z - D + 1, 0), top = map.top[i], skin = /sand|snow|podzol|moss|terracotta/.test(top || '') ? top : 'grass_block', under = /sand|terracotta/.test(skin) ? skin : 'dirt';
    if (!top || (map.water[i] && out)) continue;
    const bank = out && out < 3 && [[0, 3], [0, -3], [3, 0], [-3, 0], [2, 2], [2, -2], [-2, 2], [-2, -2]].some(([a, b]) => x + a >= 0 && z + b >= 0 && x + a < W && z + b < D && pool(x + a, z + b)), goal = bank ? Math.max(Y, Math.min(Y + out, was)) : out ? Math.max(Y - out, Math.min(Y + out, was)) : Y, wet = !out && pool(x, z);
    if (goal !== was || !out) used[i] = 1;
    if (wet) {
        for (let y = was + 1; y > Y; y--) earth(x, y, z, 'air', 1);
        if (!map.water[i]) for (let y = was + 1; y <= Y - DEEP; y++) earth(x, y, z, 'sandstone', 0);
        for (let y = Y - DEEP + 1; y <= Y; y++) if (land.name(place.x + x, y, place.z + z) !== 'water') basin.add(`${place.x + x},${y},${place.z + z}`); // the server pours it, nobody digs in water
        continue;
    }
    if (map.water[i]) {
        if (stands(x, z)) { earth(x, Y - 1, z, 'dirt', 0); earth(x, Y, z, 'grass_block', 2); } else for (let y = Y - 6; y <= Y; y++) if (land.name(place.x + x, y, place.z + z) === 'water') open.add(`${place.x + x},${y},${place.z + z}`);
        continue;
    }
    for (let y = Math.max(was + 1, goal - 4); y < goal; y++) earth(x, y, z, under === 'sand' ? 'sandstone' : under, 0);
    if (goal > was) earth(x, was, z, under, 0);
    if (goal !== was) earth(x, goal, z, skin, 2);
    for (let y = goal + 1; y <= was + 1; y++) earth(x, y, z, 'air', 1);
}
const felled = WILD ? [] : fellTrees((a, b, c) => land.name(a, b, c), map, used);

// ---- the wild way: level only where something stands, see building/blend.js. The ground parts are drawn late, so this runs again for them
const X0 = place.x - RIM, Z0 = place.z - RIM, yards = WILD && !SEABORN ? parts.filter(p => isYard(p, parts)) : [], kinds = new Map(), wild = { forest: [] };
const cellAt = (x, y, z) => {
    const id = land.at(X0 + x, y, Z0 + z);
    if (!id) return null;
    if (!kinds.has(id)) { const b = land.Block.fromStateId(id, 0), q = Object.entries(b.getProperties()); kinds.set(id, /(^|_)air$/.test(b.name) ? null : { name: b.name, state: q.length ? `${b.name}[${q.map(([k, v]) => `${k}=${v}`).join(',')}]` : b.name }); }
    return kinds.get(id);
};
const afloat = p => !(p.y > 0) && (SEABORN || pool(Math.round(p.at[0] + p.size[0] / 2), Math.round(p.at[1] + p.size[2] / 2)));
const FACES = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };
// the colors of a building run out into the meadow: patches of its own stone, earth and gravel, fewer with every step
const tint = (flat, goal, skip) => {
    const out = new Map(), EARTHY = /^(stone|cobblestone|mossy_cobblestone|.*deepslate|deepslate_tiles|tuff|tuff_bricks|.*blackstone|.*basalt|gravel|dirt|coarse_dirt|rooted_dirt|podzol|mud|packed_mud|sand|red_sand|sandstone|red_sandstone|.*terracotta|moss_block|andesite|granite|diorite|calcite|dirt_path|.*stone_bricks|magma_block|netherrack|soul_soil|.*_concrete_powder|clay|snow_block)$/, NATURE = /^(grass_block|dirt|podzol|coarse_dirt|sand|stone|moss_block|snow_block)$/;
    const own = parts.filter(p => programs.has(p.id) && !yards.includes(p) && !(p.y > 3)).map(p => { const n = new Map(); for (const c of shapes(programs.get(p.id), { isBlock, room: upright(p) }).cells) if (c.y <= 2 && EARTHY.test(c.block) && !/grass/.test(c.block)) n.set(c.block, (n.get(c.block) || 0) + 1); const l = [...n].sort((a, b) => b[1] - a[1]).slice(0, 4).map(e => e[0]), m = new Uint8Array(size * size); for (let x = 0; x < p.size[0]; x++) for (let z = 0; z < p.size[2]; z++) { const i = I(p.at[0] + x + RIM, p.at[1] + z + RIM); if (flat[i]) m[i] = 1; } return { l, d: distances(m, size, 20) }; });
    let s = Math.abs(place.x * 31 + place.z) + 7; const rand = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; }, nodes = new Map(), noise = (x, z, st) => { const a = Math.floor(x / st), b = Math.floor(z / st), e = t => t * t * (3 - 2 * t), u = e(x / st - a), v = e(z / st - b), n = (p, q) => { const k = `${st}|${p},${q}`; if (!nodes.has(k)) nodes.set(k, rand()); return nodes.get(k); }; return (n(a, b) * (1 - u) + n(a + 1, b) * u) * (1 - v) + (n(a, b + 1) * (1 - u) + n(a + 1, b + 1) * u) * v; };
    for (let x = 2; x < size - 2; x++) for (let z = 2; z < size - 2; z++) {
        const i = I(x, z);
        if (flat[i] || map.water[i] || !NATURE.test(map.top[i] || '') || skip(x, z)) continue;
        // a steep place is rock, whatever grew there
        const step = Math.max(...[[1, 0], [-1, 0], [0, 1], [0, -1]].map(([a, b]) => goal[i] - goal[I(x + a, z + b)])), near = own.reduce((m, o) => (o.d[i] < (m?.d[i] ?? 99) ? o : m), null), d = near?.d[i] ?? 99;
        if (goal[i] !== map.h[i] && step >= 2) { out.set(i, rand() < 0.5 ? 'stone' : rand() < 0.5 ? 'andesite' : near?.l[0] || 'cobblestone'); continue; }
        const reach = 5 + 11 * noise(x, z, 14);
        if (d > reach) continue;
        const chance = (1 - d / reach) * 1.15, patch = noise(x, z, 4) * 0.65 + rand() * 0.35;
        if (patch > chance * 0.85) continue;
        const l = near.l.length ? near.l : ['coarse_dirt', 'gravel'];
        out.set(i, rand() < 0.35 + 0.5 * d / reach ? ['coarse_dirt', 'gravel', 'rooted_dirt', 'coarse_dirt'][Math.floor(rand() * 4)] : l[Math.floor(noise(x, z, 3) * l.length * 0.999)]);
    }
    return out;
};
const lie = () => {
    const under = [], cap = new Int16Array(size * size).fill(999), level = new Int16Array(size * size).fill(Y), flat = new Uint8Array(size * size), noTree = new Uint8Array(size * size), roofs = new Int16Array(size * size), mark = (x, z, up, at = Y) => { const a = x + RIM, b = z + RIM; if (a < 0 || b < 0 || a >= size || b >= size) return; flat[I(a, b)] = 1; level[I(a, b)] = at; roofs[I(a, b)] = Math.max(roofs[I(a, b)], up); };
    if (!wild.forest.length) wild.forest = trees(cellAt, map);
    const natural = (x, z) => map.water[I(x + RIM, z + RIM)] && map.h[I(x + RIM, z + RIM)] >= Y; // the sea holds itself: no bank, no slab under a ship
    for (const p of parts) if (p.y > 3) { // only the trees that would grow into it have to go
        const [x0, z0, y0] = [p.at[0] + RIM - 1, p.at[1] + RIM - 1, Y + p.y - 1];
        for (const t of wild.forest) if (t.cells.some(([a, b, c]) => b >= y0 && b <= y0 + p.size[1] + 1 && a >= x0 && c >= z0 && a <= x0 + p.size[0] + 1 && c <= z0 + p.size[2] + 1)) for (const [a, c] of t.foot) noTree[I(a, c)] = 1;
    } else if (place.soft && !yards.includes(p)) { // only where the building really touches the ground
        if (!programs.has(p.id)) continue;
        const own = new Uint8Array(size * size), base = p.base ?? Y, cells = turned(p, [...shapes(programs.get(p.id), { isBlock, room: upright(p) }).cells]), at = c => [p.at[0] + c.x + RIM, p.at[1] + c.z + RIM];
        for (const c of cells) if (c.block !== 'air') { const [a, b] = at(c); if (a < 1 || b < 1 || a >= size - 1 || b >= size - 1) continue; const i = I(a, b); if (c.y <= 1) own[i] = 1; else cap[i] = Math.min(cap[i], base + c.y - 2); roofs[i] = Math.max(roofs[i], c.y + 2); }
        const inner = enclosed(own, size, 0), door = cells.filter(c => /_door$/.test(c.block) && c.y <= 2);
        for (let i = 0; i < own.length; i++) if (inner[i]) { own[i] = 1; roofs[i] = Math.max(roofs[i], 4); }
        for (const c of door) { const [a, b] = at(c), f = FACES[c.facing]; if (f) for (let k = -2; k <= 2; k++) for (const s of [-1, 0, 1]) { const u = a + f[0] * k + (f[1] ? s : 0), v = b + f[1] * k + (f[0] ? s : 0); if (u > 0 && v > 0 && u < size - 1 && v < size - 1) { own[I(u, v)] = 1; roofs[I(u, v)] = Math.max(roofs[I(u, v)], 4); } } } // a step to stand on in front of it
        for (let i = 0; i < own.length; i++) if (own[i]) { flat[i] = 1; level[i] = base; noTree[i] = 1; }
        for (const c of cells) if (c.block !== 'air') { const [a, b] = at(c); if (a >= 0 && b >= 0 && a < size && b < size) noTree[I(a, b)] = 1; }
        const g = under.find(u => u.base === base) || (under.push({ base, mark: new Uint8Array(size * size) }), under.at(-1));
        for (let i = 0; i < own.length; i++) if (own[i]) g.mark[i] = 1;
    } else if (!SEABORN && !yards.includes(p)) for (let x = -1; x <= p.size[0]; x++) for (let z = -1; z <= p.size[2]; z++) if (!afloat(p) || !natural(p.at[0] + x, p.at[1] + z)) mark(p.at[0] + x, p.at[1] + z, p.size[1] + 2, p.base ?? Y); // a building of a quarter stands at its own height
    if (!SEABORN) for (const [x1, z1, x2, z2] of spec.water || []) for (let x = x1 - 2; x <= x2 + 2; x++) for (let z = z1 - 2; z <= z2 + 2; z++) if (x + RIM >= 0 && z + RIM >= 0 && x + RIM < size && z + RIM < size && !natural(x, z)) mark(x, z, 5);
    const court = place.own || place.soft ? [] : enclosed(flat, size, 2);
    for (let i = 0; i < flat.length; i++) if (court[i]) { flat[i] = 1; roofs[i] = 14; }
    for (const p of yards) if (programs.has(p.id)) { // a square that is mostly paved is a floor, single paths follow the land
        const laid = [...paving(shapes(programs.get(p.id), { isBlock, room: p.size }).cells)].map(k => k.split(',').map(Number)).map(([x, z]) => [x + p.at[0], z + p.at[1]]).filter(([x, z]) => x >= -RIM && z >= -RIM && x < size - RIM && z < size - RIM);
        let room = 0, full = 0;
        for (let x = 0; x < p.size[0]; x++) for (let z = 0; z < p.size[2]; z++) if (!flat[I(p.at[0] + x + RIM, p.at[1] + z + RIM)]) room++;
        for (const [x, z] of laid) if (!flat[I(x + RIM, z + RIM)]) full++;
        for (const [x, z] of laid) if (full > room * 0.45) mark(x, z, 6); else noTree[I(x + RIM, z + RIM)] = 1;
    }
    wild.old ||= distances(map.h.reduce((o, g, i) => { const x = Math.floor(i / size), z = i % size; if (map.top[i] && [1, 2, 3, 5, 8].some(u => made(cellAt(x, g + u, z)?.name))) o[i] = 1; return o; }, new Uint8Array(size * size)), size);
    const rock = (x, z) => { const a = X0 + x - CAVE.x0, b = Z0 + z - CAVE.z0; return a < 0 || b < 0 || a >= CAVE.size || b >= CAVE.size || !CAVE.roof[a * CAVE.size + b]; }, skip = (x, z) => (CAVE && rock(x, z)) || wild.old[I(x, z)] <= 2 || (place.near || []).some(t => X0 + x >= t.x0 && X0 + x <= t.x1 && Z0 + z >= t.z0 && Z0 + z <= t.z1), goal = place.soft ? soften({ map, groups: under.length ? under : [], cap, seed: spec.name, skip }) : shape({ map, flat, Y, level, seed: spec.name, skip });
    if (place.soft) for (let i = 0; i < flat.length; i++) if (flat[i] && !under.some(u => u.mark[i])) goal[i] = level[i]; // a paved square
    const r = earthwork({ map, cellAt, goal, flat, roof: (x, z) => roofs[I(x, z)], noTree, forest: wild.forest });
    Object.assign(wild, { flat, noTree, goal, gone: r.gone, moved: r.moved, skip });
    wild.soil = place.soft ? tint(flat, goal, skip) : new Map();
    const laid_ = new Set(wild.soil.keys());
    r.ground = r.ground.filter(c => !(laid_.has(I(c.x, c.z)) && c.y === goal[I(c.x, c.z)] && c.block !== 'air'));
    for (const [i, b] of wild.soil) r.ground.push({ x: Math.floor(i / size), y: goal[i], z: i % size, block: b, phase: 2 });
    ground = r.ground.filter(c => c.phase === 0 && c.block === 'air' || !pool(c.x - RIM, c.z - RIM)).map(({ x, y, z, ...w }) => ({ ...w, pos: new Vec3(X0 + x, y, Z0 + z) }));
    for (const [x1, z1, x2, z2] of spec.water || []) for (let x = x1; x <= x2; x++) for (let z = z1; z <= z2; z++) {
        const i = I(x + RIM, z + RIM), was = map.h[i];
        for (let y = was + 1; y > Y; y--) earth(x, y, z, 'air', 1);
        if (!map.water[i]) for (let y = was + 1; y <= Y - DEEP; y++) earth(x, y, z, 'sandstone', 0);
        for (let y = Y - DEEP + 1; y <= Y; y++) if (land.name(place.x + x, y, place.z + z) !== 'water') basin.add(`${place.x + x},${y},${place.z + z}`);
    }
};

// ---- one part on its place
const LATE = /torch|lantern|_door$|carpet|banner|button|lever|ladder|rail$|_sign$|flower|poppy|tulip|daisy|bluet|allium|orchid|dandelion|cornflower|sapling|_bed$|pressure_plate|chain|bell|vine|candle|_head$|_skull$|short_grass|fern|tripwire/;
const FALLS = { sand: 'sandstone', red_sand: 'red_sandstone', gravel: 'andesite' };
const settle = (p, cells) => {
    const at = new Set(cells.filter(c => c.block !== 'air').map(c => `${c.x},${c.y},${c.z}`)), hollow = new Set(cells.filter(c => /^(air|water|lava)$|glass|slab|stairs|lantern/.test(c.block)).map(c => `${c.x},${c.y},${c.z}`)), out = [];
    const full = new Set(cells.filter(c => c.block !== 'air').map(c => `${c.x},${c.z}`));
    for (const c of cells) {
        if (WILD && c.block === 'air' && c.y <= 0 && !full.has(`${c.x},${c.z}`)) continue; // no trench around a round wall
        if (/_door$/.test(c.block) && (c.half === 'top' || cells.some(o => o.x === c.x && o.z === c.z && o.y === c.y - 1 && o.block === c.block))) continue; // a door brings its upper half along
        // earth that nobody will ever see stays what it is
        if (c.y + p.y < 0 && c.block !== 'air' && c.block !== 'water' && c.block !== 'lava' && [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].every(([a, b, d]) => at.has(`${c.x + a},${c.y + b},${c.z + d}`) || (c.y + b + p.y < 0 && !hollow.has(`${c.x + a},${c.y + b},${c.z + d}`)))) continue;
        const { x, y, z, up = 0, ...w } = c, high = y + p.y > 0 && !at.has(`${x},${y - 1},${z}`);
        if (high) w.block = FALLS[w.block] || w.block.replace('_concrete_powder', '_concrete');
        out.push({ ...w, pos: new Vec3(place.x + p.at[0] + x, (p.base ?? Y) + p.y + y + up, place.z + p.at[1] + z), phase: w.block === 'air' ? 3 : LATE.test(w.block) ? 8 : 5 });
    }
    return out;
};
const CLOCK = ['north', 'east', 'south', 'west'], turned = (p, from) => { // a drawing turned clockwise, stairs and logs and all
    const k = p.turn || 0, [w, h, d] = k % 2 ? [p.size[2], p.size[1], p.size[0]] : p.size;
    return !k ? from : from.map(c => ({ ...c, ...(k === 1 ? { x: d - 1 - c.z, z: c.x } : k === 2 ? { x: w - 1 - c.x, z: d - 1 - c.z } : { x: c.z, z: w - 1 - c.x }), ...(CLOCK.includes(c.facing) && { facing: CLOCK[(CLOCK.indexOf(c.facing) + k) % 4] }), ...(k % 2 && /^[xz]$/.test(c.axis || '') && { axis: c.axis === 'x' ? 'z' : 'x' }) }));
}, upright = p => ((p.turn || 0) % 2 ? [p.size[2], p.size[1], p.size[0]] : p.size);
const drawing = p => file(`parts/${p.id}.txt`), cellsOf = p => { const cells = turned(p, [...shapes(programs.get(p.id), { isBlock, room: upright(p) }).cells]); return settle(p, yards.includes(p) ? drape([...cells], (x, z) => { const i = I(p.at[0] + x + RIM, p.at[1] + z + RIM); return map.water[i] && !wild.flat[i] ? null : (wild.goal[i] ?? Y) - Y; }) : cells); };
fs.mkdirSync(file('parts'), { recursive: true });
for (const p of parts) if (fs.existsSync(drawing(p))) programs.set(p.id, fs.readFileSync(drawing(p), 'utf8'));
const assemble = () => { if (WILD) lie(); site.want.clear(); site.add(felled, 'ground'); site.add(ground, 'ground'); for (const p of parts) if (programs.has(p.id)) site.add(cellsOf(p), p.id); };
const lake = (x, y, z) => basin.has(`${x},${y},${z}`) || land.name(x, y, z) === 'water' || (SEABORN && SEA.test(land.name(x, y, z) || '')), SEA = /^(tube|brain|bubble|fire|horn)_coral|^(kelp|kelp_plant|seagrass|tall_seagrass|sea_pickle)$/, dry = w => w.block !== 'water' && w.block !== 'lava' && !SEA.test(w.block) && !(w.block === 'air' && lake(w.pos.x, w.pos.y, w.pos.z)); // water comes last, by the bucket of the server, and so does the air in a ship
const paint = async (p, from = null) => {
    const near = parts.filter(o => o !== p).map(o => `${o.name} (${(o.what || 'a working machine').slice(0, 80)}) ${Math.abs(o.at[0] - p.at[0]) > Math.abs(o.at[1] - p.at[1]) ? (o.at[0] > p.at[0] ? 'to the east' : 'to the west') : o.at[1] > p.at[1] ? 'to the south' : 'to the north'}`).slice(0, 6).join('; ');
    const r = await draw({ ...p, size: upright(p), ...(p.turn && p.front && { front: CLOCK[(CLOCK.indexOf(p.front) + 4 - p.turn) % 4] || p.front }), what: p.what + (afloat(p) ? ' It is in the water: y=0 is the surface of the water, the bottom of the water is at y=-5. Leave the water itself out.' : '') + (yards.includes(p) ? ' The land here stays wild: its own grass, trees and bumps are there already and your things are laid onto it, up and down with the ground. Draw no grass, no dirt and no floor for the whole area, only what people add: winding paths (y=0), lamps, fences, boulders, beds. Pave an area only where the text asks for a paved square.' : '') }, { style: spec.style, around: near, isBlock, dir, model: p.star ? 'claude-sonnet-5-5' : 'claude-haiku-5-5', rounds: 2, from, log: m => log(`  ${m}`) });
    if (!r) { log(`${p.name}: no usable drawing`); return false; }
    spec.cost = (spec.cost || 0) + r.cost;
    programs.set(p.id, r.text);
    return true;
};

let board = null;
const hire = async () => { const names = arg('--together').split(','); 
    // everybody comes over at once: the way can be long, and one sat in a tunnel he could not get out of
    names.forEach((n, i) => con(`tp ${n} ${place.x + Math.round(W * (0.2 + 0.6 * ((i * 0.37) % 1)))} ${Y + 14 + (i % 4) * 3 + (SKY ? Math.min(...parts.map(p => p.y)) : 0)} ${place.z + Math.round(D * (0.2 + 0.6 * ((i * 0.61) % 1)))}`));
    board = new Board(site, { log, name: spec.name, note: path.join(MC, 'bots', `.city-${slug(path.basename(dir))}.json`), crew: names, rate: +arg('--rate', 20), mend: work => { const lines = mending(work); if (lines.length) con(lines.join('\n')); } }); await board.open(); };
// water and lava that are in the way of a change go first: a pond whose bank is dug away runs over everything below it
const drain = async old => {
    const gone = new Set([...old].filter(([k, o]) => /^(water|lava)$/.test(o.block) && site.want.get(k)?.block !== o.block && !basin.has(k) && !lake(o.pos.x, o.pos.y, o.pos.z)).map(([k]) => k));
    if (!gone.size) return;
    boxes(gone, 'air');
    await sleep(1500);
};
const pour = () => { // fills as few and large boxes as possible
    const wet = new Set([...basin].filter(k => !site.want.has(k) || site.want.get(k).owner === 'ground'));
    for (const [k, w] of site.want) if (w.block === 'water') wet.add(k);
    const n = wet.size, hollow = new Set([...site.want].filter(([, w]) => w.block === 'air' && !dry(w)).map(([k]) => k));
    for (const k of hollow) wet.delete(k);
    boxes(wet, 'water');
    boxes(hollow, 'air');
    const hot = new Set([...site.want].filter(([, w]) => w.block === 'lava').map(([k]) => k)), m = hot.size;
    boxes(hot, 'lava');
    return n + m;
};
// coral dies within seconds without water, so it comes after the water. Where none will ever be, wool of the same color stands in
const WOOL = { tube: 'blue_wool', brain: 'pink_wool', bubble: 'magenta_wool', fire: 'red_wool', horn: 'yellow_wool' };
const reef = async () => {
    const all = [...site.want].filter(([, w]) => SEA.test(w.block)), wet = k => site.want.get(k)?.block === 'water' || SEA.test(site.want.get(k)?.block || '') && !/_block$/.test(site.want.get(k).block) || (basin.has(k) && (!site.want.has(k) || site.want.get(k).owner === 'ground')), by = new Map(), plants = [];
    if (!all.length) return 0;
    for (const [k, w] of all) {
        const { x, y, z } = w.pos, beside = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].some(([a, b, c]) => wet(`${x + a},${y + b},${z + c}`));
        if (/_coral_block$/.test(w.block)) { const b = beside ? w.block : WOOL[w.block.split('_')[0]]; if (!by.has(b)) by.set(b, new Set()); by.get(b).add(k); } else if (beside) plants.push(`setblock ${x} ${y} ${z} ${w.block}${/wall_fan$/.test(w.block) && w.facing ? `[facing=${w.facing}]` : ''}`);
    }
    await sleep(2500); // the water first
    for (const [b, cells] of by) boxes(cells, b);
    for (let i = 0; i < plants.length; i += 200) { con(plants.slice(i, i + 200).join('\n')); await sleep(400); }
    return all.length;
};
// machines stand last and all at once: every block exactly as it was tested. One that stands already keeps what is in its chests
const install = async () => {
    for (const [p, m] of works) {
        if (spec.parts[parts.indexOf(p)].stands) continue;
        const [x, y, z] = [place.x + p.at[0], (p.base ?? Y) + p.y, place.z + p.at[1]], [w, h, d] = m.size, low = Math.min(0, ...m.cells.map(c => c.y));
        con(`kill @e[type=item_frame,x=${x},y=${y + low},z=${z},dx=${w},dy=${h},dz=${d}]`);
        for (let q = 1; q <= h + 1; q++) con(`fill ${x} ${y + q} ${z} ${x + w - 1} ${y + q} ${z + d - 1} air`);
        await sleep(800);
        for (let i = 0; i < m.cells.length; i += 400) { con(m.cells.slice(i, i + 400).map(c => `setblock ${x + c.x} ${y + c.y} ${z + c.z} ${c.state}${c.data || ''}`).join('\n')); await sleep(450); }
        await sleep(800);
        for (const e of m.entities || []) con(`summon ${e.summon} ${x + e.x} ${y + e.y} ${z + e.z} ${e.data || ''}`);
        if (m.cells.some(c => /command_block/.test(c.state))) con('gamerule commandBlockOutput false'); // or every game writes into the chat
        if (p.machine === 'farm') con('gamerule randomTickSpeed 3'); // crops only grow when the world has random ticks
        spec.parts[parts.indexOf(p)].stands = true;
        spec.parts[parts.indexOf(p)].use = m.use;
        log(`${p.name} works: ${m.use}`);
    }
};
const boxes = (wet, block) => {
    while (wet.size) {
        const [x, y, z] = wet.values().next().value.split(',').map(Number);
        let b = z, a = x;
        while (wet.has(`${x},${y},${b + 1}`)) b++;
        const row = q => { for (let c = z; c <= b; c++) if (!wet.has(`${q},${y},${c}`)) return false; return true; };
        while (row(a + 1)) a++;
        for (let q = x; q <= a; q++) for (let c = z; c <= b; c++) wet.delete(`${q},${y},${c}`);
        con(`fill ${x} ${y} ${z} ${a} ${y} ${b} ${block}`);
    }
};
// the earth is moved by the server at once, the crew only builds
const level = async () => {
    const x0 = place.x - RIM, z0 = place.z - RIM, loaded = `${x0} ${z0} ${x0 + size} ${z0 + size}`, by = new Map();
    for (const [k, w] of site.want) if (w.owner === 'ground' && dry(w)) { const g = `${w.phase ?? 0}|${w.block}`; if (!by.has(g)) by.set(g, new Set()); by.get(g).add(k); }
    con(`forceload add ${loaded}`);
    await sleep(4000);
    if (programs.size) boxes(new Set([...open].filter(k => !site.want.has(k))), 'water'); // started before: what an older plan threw into the sea comes out again
    for (const [g, cells] of [...by].sort((a, b) => parseInt(a[0]) - parseInt(b[0]))) boxes(cells, g.split('|')[1]);
    await sleep(3000);
    log('the ground is level');
};
// everything stands: the trees and plants come up to the walls. All of it is noted in green.json, so it can go away again
const planting = () => {
    const want = new Map();
    for (const w of site.want.values()) if (w.owner !== 'ground') want.set(`${w.pos.x - X0},${w.pos.y},${w.pos.z - Z0}`, w);
    for (const [p, m] of works) for (let x = 0; x < m.size[0]; x++) for (let z = 0; z < m.size[2]; z++) want.set(`${p.at[0] + x + RIM},${(p.base ?? Y) + m.size[1]},${p.at[1] + z + RIM}`, { block: 'barrier', half: 'none' });
    for (const k of basin) { const [x, y, z] = k.split(',').map(Number); if (y === Y) want.set(`${x - X0},${y},${z - Z0}`, { block: 'water' }); }
    const r = regrow({ map, cellAt, want, seed: spec.name, ...wild, bare: (x, z) => wild.skip(x, z) || wild.soil?.has(I(x, z)) }), at = k => { const [x, y, z] = k.split(',').map(Number); return `${X0 + x},${y},${Z0 + z}`; };
    log(`green: ${r.planted} of ${r.homeless} trees planted again, ${wild.moved.length} on new ground, ${r.plants} plants, ${r.vines} vines`);
    return { green: r.green.map(({ x, y, z, name, state }) => ({ pos: new Vec3(X0 + x, y, Z0 + z), block: name, state })), clear: r.clear.map(at) };
};
const before = k => { const [x, y, z] = k.split(',').map(Number); return cellAt(x - X0, y, z - Z0)?.state || 'air'; };
const send = async (lines, n = 200) => { for (let i = 0; i < lines.length; i += n) { con(lines.slice(i, i + n).join('\n')); await sleep(350); } };
const ungrow = async (keep = new Set()) => { const old = load('green.json'); if (old) await send([...old.green, ...old.clear].reverse().filter(k => !keep.has(k) && !(site.want.has(k) && site.want.get(k).owner !== 'ground')).map(k => `setblock ${k.replace(/,/g, ' ')} ${site.want.has(k) ? site.want.get(k).block : before(k)}`)); };
const grow = async () => {
    if (!WILD) return;
    const { green, clear } = planting(), keys = green.map(g => `${g.pos.x},${g.pos.y},${g.pos.z}`);
    await ungrow(new Set([...keys, ...clear]));
    await send(clear.map(k => `setblock ${k.replace(/,/g, ' ')} air`));
    await send(green.map(g => `setblock ${g.pos.x} ${g.pos.y} ${g.pos.z} ${g.state} keep`));
    keep('green.json', { green: keys, clear });
};
const change = old => { // only the difference
    const work = [], same = (a, b) => a && a.block === b.block && a.facing === b.facing && a.half === b.half && a.axis === b.axis;
    for (const [k, w] of site.want) if (dry(w) && !same(old.get(k), w)) work.push(w);
    for (const [k, o] of old) if (!site.want.has(k) && !basin.has(k)) { const was = land.name(o.pos.x, o.pos.y, o.pos.z); work.push({ pos: o.pos, block: was && isBlock(was) && was !== 'water' ? was : 'air', phase: was ? -6 : -7 }); }
    return work;
};
// what lies below the ground is laid by the server: a pool floor or a cellar is out of reach for somebody who flies
const below = work => {
    const own = new Map(parts.map(p => [p.id, p.base ?? Y])), deep = work.filter(w => w.pos.y < (own.get(w.owner) ?? Y) && !w.facing && !w.half && !w.axis && !LATE.test(w.block) && !/stairs|slab|_log$|_wood$|pillar|basalt$/.test(w.block)), by = new Map();
    for (const w of deep.sort((a, b) => (a.block === 'air') - (b.block === 'air'))) { if (!by.has(w.block)) by.set(w.block, new Set()); by.get(w.block).add(`${w.pos.x},${w.pos.y},${w.pos.z}`); }
    for (const [b, cells] of by) boxes(cells, b);
    const gone = new Set(deep);
    return work.filter(w => !gone.has(w));
};
const settle_ = () => sleep(1500);
const pieces = (all, name) => { const work = has('--remove') ? all : below(all); for (let i = 0; i < work.length; i += 1000) site.job({ kind: 'building', name, work: work.slice(i, i + 1000) }); };
const finish = async text => {
    if (text.includes('blocks as planned') && (place.roads ?? place.own)) { await settle_(); step('paths.mjs'); }
    if (text.includes('blocks as planned') && !SEABORN && !SKY && !load('cave.json')) { await settle_(); keep('spec.json', { ...spec, done: true }); step('island.mjs', ...takenArg); } // a slab over water becomes an island
    site.open = false; con(`forceload remove ${place.x - RIM} ${place.z - RIM} ${place.x - RIM + size} ${place.z - RIM + size}`); if (board) await board.close(); keep('spec.json', / is gone$/.test(text) ? { ...spec, done: false, removed: true } : { ...spec, done: true }); log(`DONE: ${text}`); await sleep(300); process.exit(0); };
// what tools/secrets.mjs hid in a finished place is meant to be there
const secret = new Set((fs.existsSync(file('secrets')) ? fs.readdirSync(file('secrets')) : []).filter(f => /\.json$/.test(f)).flatMap(f => (load(`secrets/${f}`)?.before || []).map(([x, y, z]) => `${x},${y},${z}`))), plain = w => dry(w) && !secret.has(`${w.pos.x},${w.pos.y},${w.pos.z}`);
const check = async () => { const n = site.results.length; for (const j of site.tiles(plain)) site.job({ ...j, tries: 2 }); await sleep(500); await site.settled(); const last = site.results.slice(n); return [last.reduce((s, r) => s + r.done, 0), last.reduce((s, r) => s + r.total, 0)]; };

if (has('--turn')) {
    const [what, by] = arg('--turn', '', 2), i = Math.max(0, parts.findIndex(q => q.name.toLowerCase() === what.toLowerCase()) >= 0 ? parts.findIndex(q => q.name.toLowerCase() === what.toLowerCase()) : parts.findIndex(q => q.name.toLowerCase().includes(what.toLowerCase()))), p = parts[i], k = ((Math.round(+by / 90) % 4) + 4) % 4;
    if (!k || !programs.has(p.id)) { log(`DONE: ${p.name} stays as it is`); process.exit(0); }
    if (p.machine || parts.some(q => q.machine && q.at[0] >= p.at[0] && q.at[1] >= p.at[1] && q.at[0] < p.at[0] + p.size[0] && q.at[1] < p.at[1] + p.size[2])) { log(`DONE: ${p.name} holds a working machine and cannot be turned`); process.exit(0); }
    assemble();
    const old = new Map(site.want), was = { size: p.size, at: p.at };
    if (k % 2) { p.size = [p.size[2], p.size[1], p.size[0]]; p.at = [p.at[0] + ((was.size[0] - p.size[0]) >> 1), p.at[1] + ((was.size[2] - p.size[2]) >> 1)]; }
    const near_ = parts.some((q, j) => j !== i && !yards.includes(q) && !yards.includes(p) && p.at[0] < q.at[0] + q.size[0] && q.at[0] < p.at[0] + p.size[0] && p.at[1] < q.at[1] + q.size[2] && q.at[1] < p.at[1] + p.size[2]);
    if (k % 2 && (near_ || Math.min(...p.at) < 2 - RIM || p.at[0] + p.size[0] > size - RIM - 2 || p.at[1] + p.size[2] > size - RIM - 2)) { log(`DONE: ${p.name} has no room to stand that way, only a half turn fits`); process.exit(0); }
    p.turn = ((p.turn || 0) + k) % 4;
    if (CLOCK.includes(p.front)) p.front = CLOCK[(CLOCK.indexOf(p.front) + k) % 4];
    Object.assign(spec.parts[i], { size: p.size, at: p.at, turn: p.turn, ...(p.front && { front: p.front }) });
    keep('spec.json', spec);
    { const b = load('box.json'); if (b) keep('box.json', { ...b, x0: Math.min(b.x0, place.x + p.at[0] - 2), z0: Math.min(b.z0, place.z + p.at[1] - 2), x1: Math.max(b.x1, place.x + p.at[0] + p.size[0] + 1), z1: Math.max(b.z1, place.z + p.at[1] + p.size[2] + 1) }); }
    assemble();
    await hire();
    await drain(old);
    pieces(change(old), p.name);
    await site.settled();
    pour();
    await reef();
    await grow();
    await finish(`${p.name} is turned by ${k * 90} degrees`);
}
// --swap "part" "white_terracotta=gold_block brown_terracotta=raw_gold_block": other blocks in the same drawing, done by the server at once
if (has('--swap')) {
    const [what, how] = arg('--swap', '', 2), p = parts.find(q => q.name.toLowerCase() === what.toLowerCase()) || parts.find(q => q.name.toLowerCase().includes(what.toLowerCase())) || parts[0], pairs = how.split(/[\s,]+/).map(e => e.replace(/minecraft:/g, '').split('=')).filter(e => e.length === 2);
    const wrong = pairs.flatMap(([, b]) => [b]).filter(b => !isBlock(b));
    if (wrong.length || !pairs.length) { log(`DONE: nothing changed, there is no block ${wrong.join(', ') || 'named'}`); process.exit(0); }
    if (!programs.has(p.id)) { log(`DONE: ${p.name} has no drawing`); process.exit(0); }
    assemble();
    const old = new Map(site.want), text = programs.get(p.id), to = new Map(pairs), next_ = text.split('\n').map(l => (l.startsWith('#') ? l : l.replace(/([a-z][a-z_]+)(\[[^\]]*\])?/g, (all, w, s) => (to.has(w) ? to.get(w) + (s && (!/axis/.test(s) || /_log$|_wood$|pillar$|basalt$|_stem$|_hyphae$/.test(to.get(w))) ? s : '') : all)))).join('\n');
    if (next_ === text) { log(`DONE: nothing changed, ${p.name} is made of ${[...new Set([...shapes(text, { isBlock, room: upright(p) }).cells].map(c => c.block).filter(b => b !== 'air'))].join(', ')}`); process.exit(0); }
    fs.writeFileSync(drawing(p).replace(/\.txt$/, '.before.txt'), text);
    fs.writeFileSync(drawing(p), next_);
    programs.set(p.id, next_);
    assemble();
    const at_ = `${X0} ${Z0} ${X0 + size} ${Z0 + size}`, work = change(old).filter(w => w.owner === p.id), easy = new Map(), rest = [];
    for (const w of work) if (w.facing || w.half || w.axis) rest.push(w); else { if (!easy.has(w.block)) easy.set(w.block, new Set()); easy.get(w.block).add(`${w.pos.x},${w.pos.y},${w.pos.z}`); }
    con(`forceload add ${at_}`);
    await sleep(2000);
    for (const [b, cells] of easy) { log(`${cells.size} ${b}`); boxes(cells, b); await sleep(800); }
    if (rest.length) { await hire(); pieces(rest, p.name); await site.settled(); }
    await sleep(1500);
    await finish(`${p.name}: ${work.length} blocks swapped, ${pairs.map(e => e.join(' to ')).join(', ')}`);
}
if (has('--dump')) { assemble(); keep('hard-want.json', [...site.want.values()].map(w => ({ ...w, pos: [w.pos.x, w.pos.y, w.pos.z] }))); process.exit(0); }
if (has('--reshape')) {
    const old = new Map((load('hard-want.json') || []).map(w => [w.pos.join(','), { ...w, pos: new Vec3(...w.pos) }]));
    assemble();
    await drain(old);
    con(`forceload add ${X0} ${Z0} ${X0 + size} ${Z0 + size}`);
    await sleep(3000);
    const work = change(old), built = w => w.owner && w.owner !== 'ground', back = [], lay = new Map();
    for (const w of work) if (!built(w)) { const k = `${w.pos.x},${w.pos.y},${w.pos.z}`; if (!w.owner) back.push([w.pos, before(k)]); else { if (!lay.has(w.block)) lay.set(w.block, new Set()); lay.get(w.block).add(k); } }
    const empty = s => s === 'air', leafy = s => /leaves|_log|grass(\[|$)|fern|flower|petals|vine|bush|tulip|daisy|poppy/.test(s) && !/grass_block/.test(s);
    log(`ground: ${back.length} blocks go back to how they were, ${[...lay.values()].reduce((s, c) => s + c.size, 0)} are laid new, ${work.filter(built).length} at the buildings`);
    for (const [p, s] of back.filter(b => !empty(b[1]) && !leafy(b[1])).sort((a, b) => a[0].y - b[0].y).reduce((l, e, i) => { if (i % 200 === 0) l.push([]); l.at(-1).push(e); return l; }, []).flatMap(l => [[null, l]])) { void p; con(s.map(([q, t]) => `setblock ${q.x} ${q.y} ${q.z} ${t}`).join('\n')); await sleep(350); }
    for (const [b, cells] of [...lay].sort((a, b) => (a[0] === 'air') - (b[0] === 'air'))) boxes(cells, b);
    await sleep(2000);
    await send(back.filter(b => empty(b[1])).sort((a, b) => b[0].y - a[0].y).map(([p]) => `setblock ${p.x} ${p.y} ${p.z} air`));
    await send(back.filter(b => leafy(b[1])).sort((a, b) => a[0].y - b[0].y).map(([p, t]) => `setblock ${p.x} ${p.y} ${p.z} ${t}`));
    await hire();
    pieces(work.filter(built), 'the edges');
    await site.settled();
    pour();
    await sleep(1500);
    await grow();
    const [done, total] = await check();
    fs.rmSync(file('hard-want.json'), { force: true });
    await finish(`the land around ${spec.name} is soft now, ${done} of ${total} blocks as planned`);
}
if (has('--change')) {
    const [what, how] = arg('--change', '', 2), p = parts.find(q => q.name.toLowerCase() === what.toLowerCase()) || parts.find(q => q.name.toLowerCase().includes(what.toLowerCase())) || parts[0];
    assemble();
    const old = new Map(site.want), before = programs.get(p.id);
    if (!await paint(p, before && { text: before, change: how })) { log(`DONE: ${p.name} stays as it is`); process.exit(0); }
    if (before) fs.writeFileSync(drawing(p).replace(/\.txt$/, '.before.txt'), before);
    fs.writeFileSync(drawing(p), programs.get(p.id));
    assemble();
    await hire();
    await drain(old);
    pieces(change(old), p.name);
    await site.settled();
    pour();
    await reef();
    await grow();
    await finish(`${p.name} is changed`);
}
if (has('--remove')) {
    assemble();
    if (WILD) { con(`forceload add ${X0} ${Z0} ${X0 + size} ${Z0 + size}`); await sleep(3000); await ungrow(); }
    const old = new Map(site.want);
    for (const k of basin) { const [x, y, z] = k.split(',').map(Number); if (!old.has(k)) old.set(k, { pos: new Vec3(x, y, z) }); }
    for (const b of spec.water || []) if (WILD && map.water.some((w, i) => { const x = Math.floor(i / size) - RIM, z = i % size - RIM; return w && x >= b[0] && x <= b[2] && z >= b[1] && z <= b[3]; })) boxes(new Set([...basin].filter(k => { const [x, , z] = k.split(',').map(Number); return x >= place.x + b[0] && x <= place.x + b[2] && z >= place.z + b[1] && z <= place.z + b[3]; })), 'air'); // the sea itself stays
    else con(`fill ${place.x + b[0]} ${Y - DEEP} ${place.z + b[1]} ${place.x + b[2]} ${Y + 1} ${place.z + b[3]} air replace water`);
    for (const [p, m] of works) { const Y = p.base ?? place.y, x = place.x + p.at[0], z = place.z + p.at[1], [w, h, d] = m.size; con(`kill @e[type=item_frame,x=${x},y=${Y},z=${z},dx=${w},dy=${h},dz=${d}]`); for (let q = h + 1; q >= 0; q--) con(`fill ${x} ${Y + q} ${z} ${x + w - 1} ${Y + q} ${z + d - 1} ${q ? 'air' : 'grass_block'}`); }
    site.want.clear();
    basin.clear();
    await hire();
    await drain(old);
    pieces(change(old), 'taking it away');
    await site.settled();
    if (WILD) { // and then every block exactly as it was: grass is grass again, the vines hang where they hung
        await sleep(1500);
        const by = [new Map(), new Map()], g = load('green.json') || { green: [], clear: [] };
        for (const k of new Set([...old.keys(), ...g.green, ...g.clear])) { const s = before(k), soft = by[/^(air|water|lava|.*(_log|_block|stone|dirt|sand|gravel|leaves|podzol|clay))(\[|$)/.test(s) ? 0 : 1]; if (!soft.has(s)) soft.set(s, new Set()); soft.get(s).add(k); }
        for (const [s, cells] of by[0]) boxes(cells, s);
        await sleep(1500);
        for (const [s, cells] of by[1]) await send([...cells].sort((a, b) => (/vine/.test(s) ? -1 : 1) * (a.split(',')[1] - b.split(',')[1])).map(k => `setblock ${k.replace(/,/g, ' ')} ${s}`));
        await sleep(1500);
        fs.rmSync(file('green.json'), { force: true });
    }
    await finish(`${spec.name} is gone`);
}

assemble();
const todo = parts.filter(p => !programs.has(p.id) && !works.has(p));
const LATER = !!place.soft && todo.length > 0; // the shape of the ground follows the buildings, so they are drawn first
if (!has('--draw') && !LATER) { await level(); await hire(); for (const p of parts) if (programs.has(p.id)) pieces(cellsOf(p).filter(dry), p.name); }
const beat = setInterval(() => log(`${site.placed} blocks placed or dug, ${site.jobs.length} jobs waiting, ${board?.workers || 0} builders`), 60000);
await Promise.all(Array.from({ length: 8 }, async () => {
    for (let p; (p = todo.shift());) if (await paint(p) || await paint(p)) {
        fs.writeFileSync(drawing(p), programs.get(p.id));
        if (LATER) continue;
        if (yards.includes(p)) { assemble(); await level(); } else site.add(cellsOf(p), p.id);
        pieces(site.ownedBy(p.id).filter(dry), p.name);
    }
}));
log(`drawings done: ${programs.size} of ${parts.length}, ${(spec.cost || 0).toFixed(2)} dollars worth`);
if (LATER) { assemble(); if (!has('--draw')) { await level(); await hire(); for (const p of parts) if (programs.has(p.id)) pieces(cellsOf(p).filter(dry), p.name); } }
if (has('--draw')) { clearInterval(beat); log(`picture: ${land.picture(file('plan.json'), [...site.want.values(), ...[...basin].filter(k => !site.want.has(k) || site.want.get(k).owner === 'ground').map(k => { const [x, y, z] = k.split(',').map(Number); return { pos: new Vec3(x, y, z), block: 'water' }; }), ...(WILD ? (g => [...g.clear.map(k => ({ pos: new Vec3(...k.split(',').map(Number)), block: 'air' })), ...g.green.filter(q => !site.want.has(`${q.pos.x},${q.pos.y},${q.pos.z}`) || site.want.get(`${q.pos.x},${q.pos.y},${q.pos.z}`).block === 'air')])(planting()) : [])])}`); process.exit(0); }
await site.settled();
await sleep(1500); // the last mending lands
log('everything placed, checking it against the plan');
const [done, total] = await check();
const wet = pour(), alive = await reef();
await grow();
await install();
// ---- the last look: one pair of eyes on the whole place as it really stands, and one round of repairs
const SAME = (is, w) => { const b = is || 'air', v = w.block; return b === v || (v === 'air' && /^(water|lava)$/.test(b)) || (/^(dirt|grass_block|dirt_path|farmland)$/.test(v) && /^(dirt|grass_block|dirt_path|farmland)$/.test(b)) || (v === 'bed' && /_bed$/.test(b)) || b === v.replace(/torch$/, 'wall_torch') || b === v.replace(/(banner|sign|fan|head|skull)$/, 'wall_$1'); };
const SEEN = ['the south east: south side on the left, east side on the right', 'the north east: east side on the left, north side on the right', 'the north west: north side on the left, west side on the right', 'the south west: west side on the left, south side on the right'];
// a machine stands in its building exactly as it was tested, nobody repairs it
const geared = pos => [...works].some(([p, m]) => { const x = pos.x - place.x - p.at[0], z = pos.z - place.z - p.at[1], y = pos.y - Y - p.y; return x >= 0 && z >= 0 && x < m.size[0] && z < m.size[2] && y >= Math.min(0, ...m.cells.map(c => c.y)) && y <= m.size[1] + 1; });
const reread = async () => { const { eye, goTo } = await surveyor(); try { return await Land.read(eye, X0, Z0, size, goTo, CAVE); } finally { eye.quit(); } };
const refused = now => faults([...site.want.values()].filter(w => plain(w) && !geared(w.pos)), (x, y, z) => now.name(x, y, z), SAME);
const lastLook = async () => {
    const t = Date.now(), now = await reread(), wrong = refused(now), bad = [...wrong.values()].reduce((s, l) => s + l.length, 0);
    const shot = (turn, ...extra) => new Promise((ok, no) => execFile('python', [path.join(ROOT, 'tools/shot.py'), file('stands.json'), file(`stands-${turn}${extra.length ? 'b' : ''}.png`), '--turn', String(turn), '--px', String(Math.max(5, Math.min(12, Math.round(1300 / (W + D))))), '--max', '1300', '--deep', '3', '--crop', ...[RIM - 8, RIM - 8, RIM + W + 7, RIM + D + 7].map(v => String(Math.max(0, v))), ...extra], { windowsHide: true, timeout: 120000 }, err => (err ? no(err) : ok(fs.readFileSync(file(`stands-${turn}${extra.length ? 'b' : ''}.png`)).toString('base64')))));
    now.picture(file('stands.json'));
    // from the two sides where no hill stands in the way
    const high = [[1, 1], [1, 0], [0, 0], [0, 1]].map(([a, b], turn) => { let n = 0, s = 0; for (let x = 0; x < size; x += 2) for (let z = 0; z < size; z += 2) { const u = (a ? x : size - x) + (b ? z : size - z); if (u > size * 1.15) { n++; s += Math.max(0, (wild.goal || map.h)[I(x, z)] - Y); } } return [s / n, turn]; }), [first] = [...high].sort((a, b) => a[0] - b[0])[0].slice(1), across = high[(first + 2) % 4][0] < 6 ? (first + 2) % 4 : [(first + 1) % 4, (first + 3) % 4].sort((a, b) => high[a][0] - high[b][0])[0];
    const pictures = await Promise.all([shot(first), shot(across), shot(first, '--notrees'), shot(across, '--notrees')]);
    fs.rmSync(file('stands.json'), { force: true });
    const mine = parts.filter(p => programs.has(p.id)), told = mine.map((p, i) => {
        const list = wrong.get(p.id) || [], seen = new Map();
        for (const { w, why } of list) { if (!seen.has(why)) seen.set(why, []); seen.get(why).push(`${w.pos.x - place.x - p.at[0]} ${w.pos.y - Y - p.y} ${w.pos.z - place.z - p.at[1]}`); }
        return { n: i + 1, name: p.name, what: p.what, at: p.at, size: p.size, text: programs.get(p.id).slice(0, 9000), faults: [...seen].slice(0, 12).map(([why, where]) => `${why}, at ${where.slice(0, 4).join('; ')}${where.length > 4 ? ` and ${where.length - 4} more places` : ''}`) };
    });
    const repair = f => { // a repair is small, or it is not a repair
        const p = mine[f.part - 1];
        if (!p) return { no: 'there is no such part' };
        const draw = text => shapes(text, { isBlock, room: upright(p) }), k = c => `${c.x},${c.y},${c.z}`, text = `${programs.get(p.id)}\n# last look: ${f.why.replace(/\n/g, ' ')}\n${f.lines}`, was = draw(programs.get(p.id)), is = draw(text), a = new Map(was.cells.map(c => [k(c), c.block])), b = new Map(is.cells.map(c => [k(c), c.block]));
        let n = 0;
        for (const q of new Set([...a.keys(), ...b.keys()])) if (a.get(q) !== b.get(q)) n++;
        const most = Math.round(Math.max(250, a.size * 0.3));
        return { p, text, n, no: !n ? 'it changes nothing' : is.problems.length > was.problems.length ? is.problems.slice(was.problems.length).join('; ') : n > most ? `it changes ${n} blocks, ${most} is the most` : null };
    };
    const r = await review({ test: f => repair(f).no, name: spec.name, style: spec.style, parts: told, pictures, views: [`1 from ${SEEN[first]}`, `2 from ${SEEN[across]}`, '3 and 4 the same two without the leaves of the trees'], hands: works.size ? `Machines that work and were tested stand at ${[...works].map(([p, m]) => `${p.at.join(' ')} to ${p.at[0] + m.size[0] - 1} ${p.at[1] + m.size[2] - 1} (${p.name})`).join(', ')} of the place, x and z. Change nothing there.` : '', log });
    if (!r) return null;
    spec.cost = (spec.cost || 0) + r.cost;
    log(`last look: ${r.score}/10, ${r.verdict} ${bad} blocks refused, ${r.fixes.length} repairs, ${r.cost.toFixed(3)} dollars`);
    const old = new Map(site.want), done = [];
    for (const f of r.fixes) {
        const { p, text, n, no } = repair(f);
        if (no) { log(`repair of ${p?.name || `part ${f.part}`} left out: ${no}`); continue; }
        fs.writeFileSync(drawing(p).replace(/\.txt$/, '.before.txt'), programs.get(p.id));
        programs.set(p.id, text);
        fs.writeFileSync(drawing(p), text);
        done.push(`${p.name}: ${f.why}`);
        log(`repair of ${p.name}, ${n} blocks: ${f.why}`);
    }
    if (done.length) {
        assemble();
        await drain(old);
        pieces(change(old).filter(w => !geared(w.pos)), 'last touches');
        await site.settled();
        pour();
        await reef();
        await sleep(1500);
        await grow();
        await sleep(1000);
        const still = [...refused(await reread()).values()].flat();
        log(`after the repairs ${still.length} blocks are not as planned${still.length ? `: ${[...new Set(still.map(f => f.why))].slice(0, 6).join(', ')}` : ''}`);
    }
    log(`last look took ${Math.round((Date.now() - t) / 1000)}s`);
    return { ...r, done };
};
const looked = spec.look === false || !programs.size ? null : await lastLook().catch(err => { log(`the last look failed: ${err.stack}`); return null; });
clearInterval(beat);
await finish(`${programs.size} parts, ${done} of ${total} blocks as planned${looked?.done.length ? `, repaired after a last look: ${looked.done.join('; ')}` : ''}${wet ? `, ${wet} blocks of water or lava` : ''}${alive ? `, ${alive} of living reef` : ''}`);
