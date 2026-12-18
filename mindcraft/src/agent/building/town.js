// Where everything in a town goes. Reads the land first and fits the town to it: streets follow the slopes, houses face
// their street and stand on the ground they get, trees stay unless something needs their place.
// Pure planning: in goes a map of the land, out come lists of blocks and empty plots. Buildings are drawn by the model.
import Vec3 from 'vec3';
import { rng } from './details.js';

const SIDES = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const FACING = { '1,0': 'east', '-1,0': 'west', '0,1': 'south', '0,-1': 'north' };
const DIRS = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };
const OPPOSITE = { north: 'south', south: 'north', east: 'west', west: 'east' };
const GROUND = /^(grass_block|dirt|coarse_dirt|podzol|rooted_dirt|sand|red_sand|gravel|clay|stone|andesite|diorite|granite|snow_block|moss_block|mud|sandstone|red_sandstone|.*terracotta|deepslate|tuff|calcite|dirt_path|farmland|mycelium|.*_ore|packed_ice|ice|blue_ice|dripstone_block|blackstone|basalt|smooth_basalt|magma_block|netherrack|soul_sand|soul_soil|cobbled_deepslate|pale_moss_block|crimson_nylium|warped_nylium)$/;
export const ROAD = 1, PLOT = 2, SQUARE = 3, WALL = 4, GARDEN = 5, FIELD = 6;

// Read the surface. `nameAt(x, y, z)` gives a block name, or null for air.
export function survey(nameAt, x0, z0, size, biomeAt, low = 30) {
    const n = size * size;
    const map = { x0, z0, size, h: new Int16Array(n), top: new Array(n), water: new Uint8Array(n), tree: new Uint8Array(n), biomes: {}, woods: {} };
    for (let x = 0; x < size; x++) for (let z = 0; z < size; z++) {
        const i = x * size + z;
        for (let y = 180; y > low; y--) {
            const b = nameAt(x0 + x, y, z0 + z);
            if (!b) continue;
            if (b === 'water' || b === 'lava') { map.water[i] = 1; map.h[i] = y; map.top[i] = b; break; }
            if (/_log$/.test(b)) { map.tree[i] = 1; const w = b.replace('_log', ''); map.woods[w] = (map.woods[w] || 0) + 1; continue; }
            if (/_leaves$/.test(b)) { map.tree[i] ||= 2; continue; }
            if (GROUND.test(b)) { map.h[i] = y; map.top[i] = b; break; }
        }
        if (x % 16 === 8 && z % 16 === 8) { const b = biomeAt(x0 + x, map.h[i], z0 + z); map.biomes[b] = (map.biomes[b] || 0) + 1; }
    }
    return map;
}

// How good is this land for a town? Lower is better.
export function rateLand(map) {
    const { h, water, size, top } = map;
    let wet = 0, steep = 0, n = 0, core = 0, cores = 0;
    const settled = top.filter(t => t === 'dirt_path' || t === 'farmland').length; // somebody lives here already
    for (let x = 4; x < size - 4; x += 4) for (let z = 4; z < size - 4; z += 4) { const i = x * size + z; n++; wet += water[i]; if (Math.hypot(x - size / 2, z - size / 2) < size * 0.4) { cores++; core += water[i]; } steep += Math.min(8, Math.abs(h[i] - h[i + 4]) + Math.abs(h[i] - h[i + 4 * size])); }
    return { wet: wet / n, steep: steep / n, settled, score: steep / n * 1.4 + Math.max(0, core / cores - 0.06) * 30 + Math.max(0, wet / n - 0.2) * 8 - (wet / n > 0.02 ? 0.5 : 0) + (settled > 6 ? 9 : 0) };
}

// Whole trees that stand where something will be built, so no crown is left floating.
export function fellTrees(nameAt, map, used) {
    const { x0, z0, size, h, tree } = map, I = (x, z) => x * size + z, key = (x, y, z) => `${x},${y},${z}`;
    const isLog = b => b && /_log$|_wood$|mushroom_stem|mangrove_roots/.test(b), isLeaf = b => b && /_leaves$|^vine$|bee_nest|shroomlight|mushroom_block/.test(b);
    const doomed = new Map(), kept = new Set(), out = new Map();
    const grow = (x, y, z) => { // every log that hangs together with this one
        const group = new Set([key(x, y, z)]), queue = [[x, y, z]];
        while (queue.length && group.size < 400) {
            const [a, b, c] = queue.pop();
            for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) { const k = key(a + dx, b + dy, c + dz); if (!group.has(k) && isLog(nameAt(a + dx, b + dy, c + dz))) { group.add(k); queue.push([a + dx, b + dy, c + dz]); } }
        }
        return group;
    };
    const columns = [];
    for (let x = 0; x < size; x++) for (let z = 0; z < size; z++) if (tree[I(x, z)] === 1) for (let y = h[I(x, z)] + 1; y < h[I(x, z)] + 32; y++) if (isLog(nameAt(x0 + x, y, z0 + z))) columns.push([x, y, z]);
    for (const [x, y, z] of columns) {
        const k = key(x0 + x, y, z0 + z);
        if (doomed.has(k) || kept.has(k)) continue;
        const group = grow(x0 + x, y, z0 + z);
        const inWay = [...group].some(q => { const [a, , c] = q.split(',').map(Number); return a - x0 < 0 || c - z0 < 0 || a - x0 >= size || c - z0 >= size ? false : used[I(a - x0, c - z0)]; });
        for (const q of group) if (inWay) doomed.set(q, 1); else kept.add(q);
    }
    // a leaf goes with the nearest trunk
    const owner = new Map(), queue = [];
    for (const k of kept) { owner.set(k, 0); queue.push([k, 0]); }
    for (const k of doomed.keys()) { owner.set(k, 1); queue.push([k, 0]); out.set(k, 1); }
    for (let i = 0; i < queue.length; i++) {
        const [k, d] = queue[i], own = owner.get(k);
        if (d >= 7) continue;
        const [a, b, c] = k.split(',').map(Number);
        for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
            const q = key(a + dx, b + dy, c + dz);
            if (owner.has(q) || !isLeaf(nameAt(a + dx, b + dy, c + dz))) continue;
            owner.set(q, own);
            if (own) out.set(q, 1);
            queue.push([q, d + 1]);
        }
    }
    return [...out.keys()].map(k => { const [x, y, z] = k.split(',').map(Number); return { pos: new Vec3(x, y, z), block: 'air', phase: 0, natural: true }; });
}

const SIZES = {
    city: [
        { name: 'landmark', w: 23, d: 19, most: 4, to: 0.75, floors: [2, 4], slope: 9 }, { name: 'large building', w: 16, d: 14, most: 12, to: 0.7, floors: [2, 3], slope: 7 },
        { name: 'town house', w: 12, d: 12, most: 30, to: 0.85, floors: [2, 3], slope: 6 }, { name: 'narrow house', w: 9, d: 12, most: 30, to: 1, floors: [2, 3], slope: 6 },
        { name: 'cottage', w: 11, d: 10, most: 18, to: 1.3, floors: [1, 2], slope: 5 }],
    village: [
        { name: 'landmark', w: 16, d: 14, most: 1, to: 0.6, floors: [2, 3], slope: 6 }, { name: 'large building', w: 14, d: 12, most: 3, to: 0.8, floors: [1, 2], slope: 5 },
        { name: 'cottage', w: 11, d: 10, most: 8, to: 1.2, floors: [1, 2], slope: 5 }],
};

// `old`: what stands already on this land from the city this becomes a part of: cells Map(index -> { use, y }) and `link`, the end of one of its streets
export function planTown(map, { kind = 'village', seed = 1, palette, old = null }) {
    const { size, h, water } = map, rand = rng(`town${seed}`), I = (x, z) => x * size + z, inside = (x, z, m = 0) => x >= m && z >= m && x < size - m && z < size - m;
    const city = kind === 'city', P = palette;
    const use = new Uint8Array(size * size);
    const level = Int16Array.from(h); // the ground after the works
    if (old) for (const [i, c] of old.cells) { use[i] = c.use === ROAD || c.use === SQUARE ? ROAD : PLOT; if (use[i] === ROAD) level[i] = h[i] = c.y; }
    const blocks = new Map(), key = (x, y, z) => `${x},${y},${z}`;
    const set = (x, y, z, block, more = {}) => { if (inside(x, z)) blocks.set(key(x, y, z), { pos: new Vec3(map.x0 + x, y, map.z0 + z), block, phase: 0, ...more }); };
    const prop = (x, y, z, block, more = {}) => set(x, y, z, block, { phase: 6, ...more });
    const clear = (x, z, from, to) => { for (let y = from; y <= to; y++) if (!blocks.has(key(x, y, z))) set(x, y, z, 'air', { phase: 1, natural: true }); };
    const support = (x, z, y, block, deepest = 14) => { const i = I(x, z); for (let k = y - 1; k > Math.max(h[i] - (water[i] ? 6 : 0), y - deepest); k--) set(x, k, z, block, { phase: 2 }); };
    const pick = list => list[Math.floor(rand() * list.length)];
    const mix = list => list[Math.floor(Math.pow(rand(), 1.6) * list.length)]; // the first material most of the time
    const relief = (x0, z0, x1, z1) => { let lo = 999, hi = -999, wet = 0; for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) { const i = I(x, z); lo = Math.min(lo, h[i]); hi = Math.max(hi, h[i]); wet += water[i]; } return { lo, hi, wet }; };

    // ---- the heart of the town: flat, dry, central
    // a skyline: the great ones rise far above the rest
    const more = city && P.open ? { landmark: 3, 'large building': 2, 'town house': 1, 'narrow house': 1 } : {}, storeys = c => Math.min(7, c.floors[0] + Math.floor(rand() * (c.floors[1] - c.floors[0] + 1)) + (more[c.name] || 0));
    const R = city ? 11 : 7;
    let heart = null;
    for (let x = size * 0.3 | 0; x < size * 0.7; x += 3) for (let z = size * 0.3 | 0; z < size * 0.7; z += 3) {
        if (old && [-R, 0, R].some(a => [-R, 0, R].some(b => use[I(x + a, z + b)]))) continue;
        const r = relief(x - R, z - R, x + R, z + R), score = (r.hi - r.lo) * 3 + r.wet * 2 + Math.hypot(x - size / 2, z - size / 2) * 0.12;
        if (!heart || score < heart.score) heart = { score, x, z };
    }
    const round = [];
    for (let x = -R; x <= R; x++) for (let z = -R; z <= R; z++) if (Math.hypot(x, z) <= R + 0.3) round.push([heart.x + x, heart.z + z]);
    heart.y = round.map(([x, z]) => h[I(x, z)]).sort((a, b) => a - b)[round.length >> 1];
    for (const [x, z] of round) { use[I(x, z)] = SQUARE; level[I(x, z)] = heart.y; }

    // ---- streets: the cheapest way over the land. Slopes and water cost, an existing street is nearly free
    const rough = new Float32Array(size * size).map(() => rand() * 0.5);
    const paved = j => use[j] === ROAD || use[j] === SQUARE;
    function route(a, b, reuse = 0.35) {
        const cost = new Float32Array(size * size).fill(1e9), from = new Int32Array(size * size).fill(-1), shut = new Uint8Array(size * size), heap = [[0, I(a[0], a[1])]];
        cost[I(a[0], a[1])] = 0;
        const push = e => { heap.push(e); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
        const pop = () => { const top = heap[0], end = heap.pop(); if (heap.length) { heap[0] = end; let i = 0; for (;;) { let l = 2 * i + 1; if (l >= heap.length) break; if (l + 1 < heap.length && heap[l + 1][0] < heap[l][0]) l++; if (heap[i][0] <= heap[l][0]) break; [heap[l], heap[i]] = [heap[i], heap[l]]; i = l; } } return top; };
        const goal = I(b[0], b[1]);
        while (heap.length) {
            const [, i] = pop();
            if (i === goal) break;
            if (shut[i]) continue;
            shut[i] = 1;
            const x = Math.floor(i / size), z = i % size;
            for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
                if ((!dx && !dz) || !inside(x + dx, z + dz, 4)) continue;
                const j = I(x + dx, z + dz);
                if (shut[j] || use[j] === PLOT) continue;
                const dh = Math.abs(level[j] - level[i]), len = dx && dz ? 1.45 : 1;
                const c = cost[i] + len * (paved(j) ? reuse : 1 + rough[j]) + dh * dh * 2.5 + (water[j] ? 7 : 0);
                if (c < cost[j] - 1e-4) { cost[j] = c; from[j] = i; push([c + Math.hypot(x + dx - b[0], z + dz - b[1]) * 0.3, j]); }
            }
        }
        if (from[goal] < 0) return null;
        const path = [];
        for (let i = goal; i >= 0; i = from[i]) path.unshift([Math.floor(i / size), i % size]);
        return path;
    }
    const roads = [];
    function lay(path, width, rank) {
        if (!path || path.length < 4) return null;
        // the height of the street: smoothed, never more than one step at a time, bridges level above the water
        const fixed = path.map(([x, z]) => paved(I(x, z)));
        let y = path.map(([x, z], i) => (fixed[i] ? level[I(x, z)] : h[I(x, z)] + (water[I(x, z)] ? 2 : 0)));
        const at = (list, i) => list[Math.max(0, Math.min(list.length - 1, i))];
        for (let n = 0; n < 5; n++) y = y.map((v, i) => (fixed[i] ? v : (at(y, i - 2) + at(y, i - 1) + v + at(y, i + 1) + at(y, i + 2)) / 5));
        y = y.map(Math.round);
        for (let n = 0; n < 3; n++) {
            for (let i = 1; i < y.length; i++) if (!fixed[i]) y[i] = Math.max(y[i - 1] - 1, Math.min(y[i - 1] + 1, y[i]));
            for (let i = y.length - 2; i >= 0; i--) if (!fixed[i]) y[i] = Math.max(y[i + 1] - 1, Math.min(y[i + 1] + 1, y[i]));
        }
        const road = { path: path.map(([x, z], i) => ({ x, z, y: y[i] })), width, rank, cells: [] }, half = width / 2, near = new Map();
        road.path.forEach((p, i) => { // every square takes its height from the closest point of the street
            for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) {
                const x = p.x + dx, z = p.z + dz, far = Math.hypot(dx, dz);
                if (far > half || !inside(x, z, 1) || use[I(x, z)]) continue;
                const was = near.get(I(x, z));
                if (!was || far < was.far) near.set(I(x, z), { x, z, y: p.y, i, far, bridge: !!water[I(x, z)] });
            }
        });
        for (const c of near.values()) { use[I(c.x, c.z)] = ROAD; level[I(c.x, c.z)] = c.y; c.edge = c.far > half - 1; road.cells.push(c); }
        roads.push(road);
        return road;
    }
    const arms = city ? 5 : 3, spin = rand() * Math.PI * 2, wallR = size * (P.open ? 0.49 : 0.42), reach = city ? size * 0.47 : size * 0.43, mains = [];
    if (old?.link) { const road = lay(route([heart.x, heart.z], [old.link.x, old.link.z]), city ? 5 : 3, 1); if (road) mains.push(road); }
    for (let k = 0; k < arms; k++) { // aim each main street at the driest, gentlest way out
        let best = null;
        for (let t = -0.4; t <= 0.4; t += 0.1) {
            const a = spin + (k / arms) * Math.PI * 2 + t, x = Math.max(6, Math.min(size - 7, Math.round(heart.x + Math.cos(a) * reach))), z = Math.max(6, Math.min(size - 7, Math.round(heart.z + Math.sin(a) * reach)));
            const c = Math.abs(h[I(x, z)] - heart.y) + water[I(x, z)] * 30 + Math.abs(t) * 6;
            if (!best || c < best.c) best = { c, x, z };
        }
        const road = lay(route([heart.x, heart.z], [best.x, best.z]), city ? 5 : 3, 1);
        if (road) mains.push(road);
    }
    const heading = (road, i) => { const q = road.path[Math.min(road.path.length - 1, i + 4)], o = road.path[Math.max(0, i - 4)], d = [q.x - o.x, q.z - o.z], n = Math.hypot(...d) || 1; return [d[0] / n, d[1] / n]; };
    const spur = (road, at, side, length, rank, width) => {
        const p = road.path[at], [dx, dz] = heading(road, at), nx = -dz * side, nz = dx * side;
        const to = [Math.round(p.x + nx * length + (rand() - 0.5) * 10), Math.round(p.z + nz * length + (rand() - 0.5) * 10)];
        if (!inside(to[0], to[1], 6) || water[I(to[0], to[1])] || (city && Math.hypot(to[0] - heart.x, to[1] - heart.z) > wallR - 8)) return null;
        for (let k = 0.45; k <= 1; k += 0.18) { // not alongside another street
            const x = Math.round(p.x + (to[0] - p.x) * k), z = Math.round(p.z + (to[1] - p.z) * k);
            for (let a = -9; a <= 9; a += 3) for (let b = -9; b <= 9; b += 3) if (inside(x + a, z + b) && paved(I(x + a, z + b))) return null;
        }
        return lay(route([p.x, p.z], to), width, rank);
    };
    if (city) { // a ring street ties the main streets together
        const ring = mains.map(r => r.path[Math.floor(r.path.length * 0.55)]).sort((a, b) => Math.atan2(a.z - heart.z, a.x - heart.x) - Math.atan2(b.z - heart.z, b.x - heart.x));
        ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; lay(route([p.x, p.z], [q.x, q.z], 0.8), 4, 2); });
    }
    for (const rank of city ? [2, 3] : [2]) for (const road of roads.filter(r => r.rank < rank || (city && rank === 3 && r.rank === 2))) {
        let side = rand() < 0.5 ? 1 : -1;
        for (let at = road.rank === 1 ? R + 12 : 12; at < road.path.length - 6; at += (city ? 9 : 12) + Math.floor(rand() * 7)) { spur(road, at, side, (city ? 28 : 22) + rand() * 16, rank, 3); side = -side; }
    }

    // ---- plots, biggest first, from the middle out; each faces the street it stands on
    const plots = [], counts = {}, rejects = {}, no = why => { rejects[why] = (rejects[why] || 0) + 1; };
    const along = list => { const slots = []; for (const road of list) for (let i = 2; i < road.path.length - 1; i++) {
        const [dx, dz] = heading(road, i), p = road.path[i], flat = Math.abs(dx) >= Math.abs(dz);
        const far = Math.hypot(p.x - heart.x, p.z - heart.z), slant = Math.min(Math.abs(dx), Math.abs(dz)) > 0.45;
        for (const s of [1, -1]) { slots.push({ p, out: flat ? [0, s] : [s, 0], road, far }); if (slant) slots.push({ p, out: flat ? [s, 0] : [0, s], road, far: far + 3 }); }
    }
    return slots; };
    const square = [];
    for (const [ox, oz] of SIDES) for (let t = -R + 2; t <= R - 2; t++) square.push({ p: { x: heart.x + ox * R + (ox ? 0 : t), z: heart.z + oz * R + (oz ? 0 : t), y: heart.y }, out: [ox, oz], road: { width: 1, rank: 0 }, far: 0 });
    const settlePlots = slots => {
    slots.sort((a, b) => a.far - b.far);
    for (const c of SIZES[kind]) for (const s of slots) {
        if ((counts[c.name] || 0) >= c.most) break;
        if (s.far > c.to * size * 0.45 || (c.name === 'landmark' && s.road.rank > 1)) continue;
        if (c.name === 'landmark' && plots.some(p => p.kind === 'landmark' && Math.hypot((p.x0 + p.x1) / 2 - s.p.x, (p.z0 + p.z1) / 2 - s.p.z) < size * 0.16)) continue;
        const [ox, oz] = s.out, half = c.w >> 1;
        // out from the middle of the street until the pavement ends, then the front of the plot
        let gap = 1;
        while (gap < 8 && inside(s.p.x + ox * gap, s.p.z + oz * gap) && paved(I(s.p.x + ox * gap, s.p.z + oz * gap))) gap++;
        if (gap >= 8) { no('gap'); continue; }
        if (c.name === 'cottage' || !city) gap += 1 + Math.floor(rand() * 2);
        // further back from the street if it bends right here
        let spot = 'taken';
        const fit = gap => {
        const ax = ox ? s.p.x + ox * gap : s.p.x - half, az = oz ? s.p.z + oz * gap : s.p.z - half;
        const bx = ox ? ax + ox * (c.d - 1) : ax + c.w - 1, bz = oz ? az + oz * (c.d - 1) : az + c.w - 1;
        const [x0, x1, z0, z1] = [Math.min(ax, bx), Math.max(ax, bx), Math.min(az, bz), Math.max(az, bz)];
        if (!inside(x0, z0, 5) || !inside(x1, z1, 5)) return 'edge';
        if (city && [[x0, z0], [x1, z1], [x0, z1], [x1, z0]].some(([x, z]) => Math.hypot(x - heart.x, z - heart.z) > wallR - 5)) return 'wall';
        const m = city ? 1 : 2;
        let free = true;
        for (let x = x0 - m; x <= x1 + m && free; x++) for (let z = z0 - m; z <= z1 + m; z++) { const u = use[I(x, z)]; if (u === PLOT || (u && x >= x0 && x <= x1 && z >= z0 && z <= z1)) { free = false; break; } }
        return free ? { x0, x1, z0, z1 } : 'taken';
        };
        for (let back = 0; back <= (c.name === 'landmark' ? 7 : 5) && spot === 'taken'; back++) spot = fit(gap + back);
        if (typeof spot === 'string') { no(spot); continue; }
        const { x0, x1, z0, z1 } = spot;
        const r = relief(x0, z0, x1, z1);
        if (r.wet || r.hi - r.lo > c.slope * (P.open ? 1.7 : 1)) { no(r.wet ? 'wet' : 'steep'); continue; }
        const ys = [];
        for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) ys.push(h[I(x, z)]);
        ys.sort((a, b) => a - b);
        const middle = ys[ys.length >> 1], y = Math.max(s.p.y, Math.min(s.p.y + 2, middle));
        if (Math.abs(y - middle) > (P.open ? 6 : 3)) { no('height'); continue; }
        for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) use[I(x, z)] = PLOT;
        counts[c.name] = (counts[c.name] || 0) + 1;
        plots.push({ id: plots.length + 1, kind: c.name, w: c.w, d: c.d, floors: storeys(c), x0, z0, x1, z1, y, front: FACING[`${-ox},${-oz}`], far: Math.round(s.far), square: s.road.rank === 0 });
    }
    };
    settlePlots([...square, ...along(roads)]);
    // whatever is still empty: a house where one fits, then a lane from its door to the closest street
    const middle = list => list.sort((a, b) => a - b)[list.length >> 1];
    for (const c of city ? SIZES.city.slice(2) : SIZES.village.slice(2)) {
        for (let n = 0; n < 60 && (counts[c.name] || 0) < c.most; n++) {
            // steps to the closest street, around houses and water
            const far = new Int16Array(size * size).fill(-1), queue = [];
            for (let i = 0; i < far.length; i++) if (paved(i)) { far[i] = 0; queue.push(i); }
            for (let k = 0; k < queue.length; k++) { const i = queue[k], x = Math.floor(i / size), z = i % size; for (const [dx, dz] of SIDES) { const j = I(x + dx, z + dz); if (inside(x + dx, z + dz, 4) && far[j] < 0 && use[j] !== PLOT && !water[j]) { far[j] = far[i] + 1; queue.push(j); } } }
            let best = null;
            for (const [ox, oz] of SIDES) { // the way the front looks
                const w = ox ? c.d : c.w, d = ox ? c.w : c.d;
                for (let x0 = 6; x0 + w < size - 6; x0 += 2) for (let z0 = 6; z0 + d < size - 6; z0 += 2) {
                    const x1 = x0 + w - 1, z1 = z0 + d - 1, door = [ox > 0 ? x1 + 2 : ox < 0 ? x0 - 2 : (x0 + x1) >> 1, oz > 0 ? z1 + 2 : oz < 0 ? z0 - 2 : (z0 + z1) >> 1], way = far[I(...door)];
                    const out = Math.hypot((x0 + x1) / 2 - heart.x, (z0 + z1) / 2 - heart.z);
                    if (way < 0 || way > 26 || (best && way + out * 0.1 >= best.cost) || out > (city ? wallR - 10 : size * 0.34)) continue;
                    let free = true;
                    for (let x = x0 - 1; x <= x1 + 1 && free; x++) for (let z = z0 - 1; z <= z1 + 1; z++) if (use[I(x, z)] && !(use[I(x, z)] === ROAD && (x < x0 || x > x1 || z < z0 || z > z1)) || water[I(x, z)]) { free = false; break; }
                    if (!free) continue;
                    const r = relief(x0, z0, x1, z1);
                    if (r.hi - r.lo <= c.slope) best = { cost: way + out * 0.1, x0, z0, x1, z1, door, way, ox, oz, out };
                }
            }
            if (!best) break;
            const { x0, z0, x1, z1, door, way } = best, ys = [];
            for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) { use[I(x, z)] = PLOT; ys.push(h[I(x, z)]); }
            if (way > 1) lay(route(door, [heart.x, heart.z], 0.1), 2.2, 4);
            counts[c.name] = (counts[c.name] || 0) + 1;
            plots.push({ id: plots.length + 1, kind: c.name, w: c.w, d: c.d, floors: storeys(c), x0, z0, x1, z1, y: Math.max(level[I(...door)] - 1, Math.min(level[I(...door)] + 2, middle(ys))), front: FACING[`${best.ox},${best.oz}`], far: Math.round(best.out) });
        }
    }

    // ---- groundwork
    for (const road of roads) for (const c of road.cells) {
        const { x, z, y } = c, i = I(x, z);
        if (c.bridge || y - h[i] > 3) {
            set(x, y, z, c.edge ? P.bridgeEdge : P.bridge, { phase: 3 });
            if (c.edge && road.width > 3) prop(x, y + 1, z, P.rail);
            if (c.i % 7 === 3 && c.edge) support(x, z, y, P.foundation, 20);
        } else { set(x, y, z, mix(road.rank === 1 || city ? P.road : P.lane), { phase: 3 }); if (y > h[i] + 1) support(x, z, y, 'dirt'); }
        clear(x, z, y + 1, Math.max(h[i] + 1, y + 4));
        // half a step where the street climbs
        const here = road.path[c.i], next = road.path[c.i + 1], prev = road.path[c.i - 1];
        const up = next && next.y === here.y + 1 ? next : prev && prev.y === here.y + 1 ? prev : null;
        if (up && !c.bridge) set(x, y + 1, z, P.stepSlab, { phase: 4, half: 'bottom' });
    }
    for (const [x, z] of round) {
        const i = I(x, z), far = Math.hypot(x - heart.x, z - heart.z);
        set(x, heart.y, z, Math.abs(far - R + 1) < 0.7 || Math.abs(far - R * 0.45) < 0.6 ? P.squareTrim : mix(P.square), { phase: 3 });
        if (heart.y > h[i] + 1) support(x, z, heart.y, 'dirt');
        clear(x, z, heart.y + 1, Math.max(h[i] + 1, heart.y + 6));
    }
    // the land next to streets comes up or down in steps, so nothing ends in a cliff
    let front = [];
    for (let x = 1; x < size - 1; x++) for (let z = 1; z < size - 1; z++) if (paved(I(x, z)) && !water[I(x, z)]) front.push([x, z]);
    const shaped = new Set();
    for (let n = 0; n < 5; n++) {
        const next = [];
        for (const [x, z] of front) for (const [dx, dz] of SIDES) {
            const a = x + dx, b = z + dz, i = I(a, b);
            if (!inside(a, b, 1) || use[i] || water[i] || shaped.has(i)) continue;
            const d = level[i] - level[I(x, z)];
            if (Math.abs(d) <= 1) continue;
            const y = level[I(x, z)] + Math.sign(d), skin = /sand|terracotta|snow|podzol|moss/.test(map.top[i] || '') ? map.top[i] : 'grass_block', under = /sand|terracotta/.test(skin) ? skin : 'dirt';
            shaped.add(i);
            level[i] = y;
            for (let k = y + 1; k <= h[i] + 2; k++) set(a, k, b, 'air', { phase: 1, natural: true });
            for (let k = h[i]; k < y; k++) set(a, k, b, under, { phase: 2 });
            set(a, y, b, skin, { phase: 2 });
            next.push([a, b]);
        }
        front = next;
    }

    // ---- what makes it a place
    const taken = (x, z) => !inside(x, z, 2) || use[I(x, z)] || water[I(x, z)];
    const Y = (x, z) => level[I(x, z)];
    const lamp = (x, z) => {
        if (taken(x, z)) return;
        const y = Y(x, z), tall = 3 + Math.floor(rand() * 2), style = Math.floor(rand() * 3);
        use[I(x, z)] = GARDEN;
        prop(x, y + 1, z, style === 2 ? P.lampFoot : P.post);
        for (let k = 2; k <= tall; k++) prop(x, y + k, z, P.post);
        if (style === 1) { const [dx, dz] = pick(SIDES); if (inside(x + dx, z + dz) && use[I(x + dx, z + dz)] !== PLOT) { prop(x + dx, y + tall, z + dz, P.post); prop(x + dx, y + tall - 1, z + dz, 'lantern', { half: 'top', phase: 7 }); return; } }
        prop(x, y + tall + 1, z, P.lamp || 'lantern', { phase: 7 });
    };
    for (const road of roads) {
        let side = 1;
        for (let i = 5; i < road.path.length - 2; i += 8 + Math.floor(rand() * 3)) { const p = road.path[i], [dx, dz] = heading(road, i), off = Math.ceil(road.width / 2) + 1; if (Math.abs(dx) >= Math.abs(dz)) lamp(p.x, p.z + off * side); else lamp(p.x + off * side, p.z); side = -side; }
    }

    // the square: a fountain in the middle, market stalls around it
    const hy = heart.y, F = city ? 4 : 2;
    for (let x = -F; x <= F; x++) for (let z = -F; z <= F; z++) {
        const far = Math.hypot(x, z);
        if (far > F + 0.35) continue;
        if (far > F - 0.75 || far < 0.5) prop(heart.x + x, hy + 1, heart.z + z, P.fountain);
        else prop(heart.x + x, hy + 1, heart.z + z, 'water', { phase: 8 });
    }
    const spout = city ? 5 : 3;
    for (let k = 2; k <= spout; k++) prop(heart.x, hy + k, heart.z, k === spout ? 'sea_lantern' : P.fountainPost);
    const colours = ['red', 'blue', 'yellow', 'green', 'orange', 'purple', 'cyan', 'white'];
    const goods = [['barrel', 'hay_block'], ['pumpkin', 'melon'], ['barrel', 'composter'], ['bookshelf', 'barrel'], ['cauldron', 'barrel'], ['dried_kelp_block', 'barrel']];
    const stall = (cx, cz, n) => {
        const colour = colours[(n * 3 + Math.floor(rand() * 2)) % colours.length], [a, b] = goods[n % goods.length];
        for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) {
            if (x && z) for (let k = 1; k <= 2; k++) prop(cx + x, hy + k, cz + z, P.post);
            prop(cx + x, hy + 3, cz + z, x ? `${colour}_wool` : 'white_wool');
            if (z && !x) prop(cx + x, hy + 1, cz + z, z < 0 ? a : b);
        }
    };
    const stalls = city ? 7 : 3;
    for (let k = 0; k < stalls; k++) { const a = spin + ((k + 0.5) / stalls) * Math.PI * 2; stall(Math.round(heart.x + Math.cos(a) * R * 0.72), Math.round(heart.z + Math.sin(a) * R * 0.72), k); }

    if (city && !P.open) cityWall();

    function cityWall() {
        const wall = (x, y, z, block) => set(x, y, z, block, { phase: 5, wall: true });
        const ring = [];
        for (let k = 0, steps = Math.round(wallR * 8); k < steps; k++) { const a = (k / steps) * Math.PI * 2, x = Math.round(heart.x + Math.cos(a) * wallR), z = Math.round(heart.z + Math.sin(a) * wallR); if (!ring.length || ring.at(-1).x !== x || ring.at(-1).z !== z) ring.push({ x, z, a, ok: inside(x, z, 4) }); }
        const n = ring.length, raw = ring.map(p => (p.ok ? h[I(p.x, p.z)] + water[I(p.x, p.z)] : NaN));
        const top = raw.map((_, i) => { let s = 0, c = 0; for (let k = -9; k <= 9; k++) { const v = raw[(i + k + n) % n]; if (!Number.isNaN(v)) { s += v; c++; } } return c ? Math.round(s / c) + 7 : NaN; });
        const atGate = ring.map(p => p.ok && roads.some(r => r.rank === 1 && r.path.some(q => Math.hypot(q.x - p.x, q.z - p.z) < r.width / 2 + 0.8)));
        const around = (p, r) => [Math.round(heart.x + Math.cos(p.a) * (wallR + r)), Math.round(heart.z + Math.sin(p.a) * (wallR + r))];
        ring.forEach((p, i) => {
            if (!p.ok) return;
            for (const r of [-1, 0, 1, 2]) {
                const [x, z] = around(p, r);
                if (!inside(x, z, 1) || use[I(x, z)] === PLOT || blocks.get(key(x, top[i], z))?.wall) continue;
                const onRoad = use[I(x, z)] === ROAD, ground = h[I(x, z)], low = onRoad || atGate[i] ? (onRoad ? level[I(x, z)] : ground) + 6 : ground - (water[I(x, z)] ? 4 : 1);
                for (let y = Math.max(low, top[i] - 18); y <= Math.max(top[i], low + 1); y++) wall(x, y, z, mix(P.wall));
                if (r === 2) { wall(x, Math.max(top[i], low + 1) + 1, z, P.wall[0]); if (i % 2 === 0) wall(x, Math.max(top[i], low + 1) + 2, z, P.wall[0]); }
                if (!onRoad) use[I(x, z)] = WALL;
            }
        });
        // towers: a pair at every gate, and one every so often
        const wish = [];
        for (let i = 0; i < n; i++) if (atGate[i]) { if (!atGate[(i + 1) % n]) wish.push(i + 4); if (!atGate[(i - 1 + n) % n]) wish.push(i - 4 + n); }
        for (let i = 0; i < n; i += 28) wish.push(i);
        const done = [];
        for (const k of wish) {
            const p = ring[k % n], ty = top[k % n];
            if (!p.ok || done.some(q => Math.hypot(q.x - p.x, q.z - p.z) < 9)) continue;
            done.push(p);
            const high = ty + 4 + Math.floor(rand() * 3), r = 3;
            for (let x = -r; x <= r; x++) for (let z = -r; z <= r; z++) {
                const far = Math.hypot(x, z), X = p.x + x, Z = p.z + z;
                if (far > r + 0.4 || !inside(X, Z, 1) || [ROAD, PLOT].includes(use[I(X, Z)])) continue;
                const shell = far > r - 0.7, ground = h[I(X, Z)];
                for (let y = ground - (water[I(X, Z)] ? 4 : 1); y <= high; y++) {
                    if (shell) wall(X, y, Z, (y - ty + 80) % 4 === 2 && (!x || !z) && y > ground + 3 && y < high ? 'iron_bars' : mix(P.wall));
                    else if (y === ty || y === high) wall(X, y, Z, P.wall[0]);
                    else if (y > ground) set(X, y, Z, 'air', { phase: 1, natural: true });
                }
                if (shell) { wall(X, high + 1, Z, P.wall[0]); wall(X, high + 2, Z, P.wall[0]); }
                use[I(X, Z)] = WALL;
            }
            for (let t = 0; t <= r + 1; t++) for (let x = -(r - t + 1); x <= r - t + 1; x++) for (let z = -(r - t + 1); z <= r - t + 1; z++) if (Math.hypot(x, z) <= r - t + 1.3 && inside(p.x + x, p.z + z)) for (const up of t ? [0, 1] : [0]) wall(p.x + x, high + 3 + (t ? t * 2 - 1 : 0) + up, p.z + z, P.towerRoof);
        }
    }

    // fields on the outskirts, small trees and flowers in what is left
    const openSpot = (w, d, test) => {
        for (let n = 0; n < 80; n++) {
            const x = 6 + Math.floor(rand() * (size - w - 12)), z = 6 + Math.floor(rand() * (size - d - 12));
            if (!test(Math.hypot(x + w / 2 - heart.x, z + d / 2 - heart.z))) continue;
            const r = relief(x - 1, z - 1, x + w, z + d);
            if (r.wet || r.hi - r.lo > 1) continue;
            let ok = true;
            for (let i = x - 1; i <= x + w && ok; i++) for (let j = z - 1; j <= z + d; j++) if (use[I(i, j)] || shaped.has(I(i, j))) { ok = false; break; }
            if (ok) return { x, z, y: r.lo };
        }
        return null;
    };
    const crops = ['wheat', 'carrots', 'potatoes', 'beetroots'];
    for (let n = 0; n < (city ? 9 : 4); n++) {
        const w = 7 + Math.floor(rand() * 4), d = 7 + Math.floor(rand() * 5), s = openSpot(w, d, far => far > size * (city ? 0.25 : 0.2));
        if (!s) continue;
        const crop = crops[n % crops.length], gate = 1 + Math.floor(rand() * (w - 2));
        for (let x = 0; x < w; x++) for (let z = 0; z < d; z++) {
            const X = s.x + x, Z = s.z + z, rim = !x || !z || x === w - 1 || z === d - 1;
            use[I(X, Z)] = FIELD;
            clear(X, Z, s.y + 1, s.y + 3);
            if (rim) { set(X, s.y, Z, 'grass_block', { phase: 2 }); prop(X, s.y + 1, Z, !z && x === gate ? P.gate : P.fence, !z && x === gate ? { facing: 'north' } : {}); }
            else if (x === (w >> 1)) { set(X, s.y - 1, Z, 'dirt', { phase: 2 }); set(X, s.y, Z, 'water', { phase: 8 }); }
            else { set(X, s.y, Z, 'farmland', { phase: 7 }); set(X, s.y + 1, Z, crop, { phase: 9 }); }
        }
        prop(s.x, s.y + 2, s.z, 'lantern', { phase: 7 });
        prop(s.x + w - 1, s.y + 2, s.z + d - 1, 'lantern', { phase: 7 });
    }
    const flowers = ['poppy', 'dandelion', 'cornflower', 'oxeye_daisy', 'azure_bluet', 'allium', 'orange_tulip', 'pink_tulip'];
    const tree = (x, z) => { // small trees of the local wood, each grown a little differently
        const y = Y(x, z), tall = 4 + Math.floor(rand() * 3);
        for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) for (let dy = -1; dy <= 2; dy++) {
            if (Math.hypot(dx, dz) + Math.max(0, dy) * 0.9 + (rand() - 0.5) * 0.7 < 2.5 && inside(x + dx, z + dz) && !blocks.has(key(x + dx, y + tall + dy, z + dz))) prop(x + dx, y + tall + dy, z + dz, P.leaves);
        }
        for (let k = 1; k <= tall; k++) prop(x, y + k, z, P.log, { phase: 5 });
        use[I(x, z)] = GARDEN;
    };
    const around = [-3, -2, -1, 0, 1, 2, 3];
    let planted = 0;
    for (let n = 0; n < size * size / 50; n++) {
        const x = 3 + Math.floor(rand() * (size - 6)), z = 3 + Math.floor(rand() * (size - 6)), far = Math.hypot(x - heart.x, z - heart.z);
        if (taken(x, z) || far > size * 0.42) continue;
        const street = SIDES.some(([dx, dz]) => [2, 3].some(k => inside(x + dx * k, z + dz * k) && use[I(x + dx * k, z + dz * k)] === ROAD));
        const crowded = around.some(dx => around.some(dz => inside(x + dx, z + dz) && ([PLOT, WALL].includes(use[I(x + dx, z + dz)]) || map.tree[I(x + dx, z + dz)] === 1)));
        if (P.log && !crowded && rand() < 0.3 && planted < (city ? 90 : 14)) { tree(x, z); planted++; }
        else if (rand() < (street ? 0.6 : 0.3)) {
            const kind = pick(flowers);
            for (let k = 0; k < 6; k++) { const a = x + Math.floor(rand() * 4) - 1, b = z + Math.floor(rand() * 4) - 1; if (!taken(a, b) && map.top[I(a, b)] === 'grass_block') { prop(a, Y(a, b) + 1, b, P.bush && rand() < 0.15 ? P.bush : kind, { phase: 9 }); use[I(a, b)] = GARDEN; } }
        }
    }
    return { kind, rejects, heart: { x: heart.x + map.x0, y: heart.y, z: heart.z + map.z0 }, plots, roads, linked: !!old?.link && mains[0]?.path.at(-1).x === old.link.x && mains[0].path.at(-1).z === old.link.z, blocks: [...blocks.values()], use, level, wallR };
}

// Put a drawn building on its plot: turned to the street, on a footing that follows the ground, with a path to the street.
export function settle(map, town, plot, house, door, P) {
    const { size, h } = map, I = (x, z) => x * size + z, out = [], { width, depth } = house;
    const w = plot.x1 - plot.x0 + 1, d = plot.z1 - plot.z0 + 1;
    // against the street side of the plot, in the middle of it
    const ox = plot.front === 'west' ? plot.x0 : plot.front === 'east' ? plot.x1 - width + 1 : plot.x0 + ((w - width) >> 1);
    const oz = plot.front === 'north' ? plot.z0 : plot.front === 'south' ? plot.z1 - depth + 1 : plot.z0 + ((d - depth) >> 1);
    const origin = new Vec3(map.x0 + ox, plot.y, map.z0 + oz), floor = new Set(), columns = new Map();
    for (const c of house.cells.values()) { if (c.y === 0) floor.add(`${c.x},${c.z}`); columns.set(`${c.x},${c.z}`, Math.max(c.y, columns.get(`${c.x},${c.z}`) ?? 0)); }
    const add = (x, y, z, block, phase, more = {}) => out.push({ pos: new Vec3(map.x0 + x, y, map.z0 + z), block, phase, ...more });
    const steps = [];
    if (door) {
        const [dx, dz] = DIRS[door.facing];
        let y = plot.y;
        for (let k = 1; k <= 14; k++) {
            const lx = door.x + dx * k, lz = door.z + dz * k, x = ox + lx, z = oz + lz;
            if (x < 0 || z < 0 || x >= size || z >= size) break;
            if (floor.has(`${lx},${lz}`)) continue; // still on the porch
            const u = town.use[I(x, z)], goal = town.level[I(x, z)];
            if (u === ROAD || u === SQUARE) break;
            const next = y + Math.sign(goal - y);
            steps.push({ x, z, y: next, down: next < y, up: next > y });
            y = next;
            if (y === goal && k > 6) break;
        }
    }
    const onPath = new Set(steps.map(s => `${s.x},${s.z}`));
    for (let x = -2; x <= width + 1; x++) for (let z = -2; z <= depth + 1; z++) {
        const X = ox + x, Z = oz + z;
        if (X < 0 || Z < 0 || X >= size || Z >= size) continue;
        const ground = town.level[I(X, Z)], was = h[I(X, Z)], own = floor.has(`${x},${z}`), tall = plot.y + (columns.get(`${x},${z}`) ?? 0);
        for (let y = plot.y + 1; y <= Math.max(was + 2, own ? tall : plot.y + 3); y++) if (!house.cells.has(`${x},${y - plot.y},${z}`)) add(X, y, Z, 'air', -5, { natural: true });
        if (own) { for (let y = plot.y - 1; y >= Math.min(was, plot.y - 1); y--) add(X, y, Z, P.foundation, -3, y < was ? { any: true } : {}); continue; }
        if ([ROAD, SQUARE, PLOT].includes(town.use[I(X, Z)]) && town.use[I(X, Z)] !== PLOT || onPath.has(`${X},${Z}`)) continue;
        if (town.use[I(X, Z)] === PLOT && (X < plot.x0 || X > plot.x1 || Z < plot.z0 || Z > plot.z1)) continue; // a neighbour's
        // grass up to the wall: a shallow bank, not a pit
        const ring = x < -1 || z < -1 || x > width || z > depth ? 1 : 0, want = ground < plot.y ? Math.max(ground, plot.y - ring) : Math.min(ground, plot.y + ring);
        if (want === ground && ground === was || was <= 30) continue;
        const skin = /sand|terracotta|snow|podzol|moss/.test(map.top[I(X, Z)] || '') ? map.top[I(X, Z)] : 'grass_block';
        for (let y = was; y < want; y++) add(X, y, Z, /sand|terracotta/.test(skin) ? skin : 'dirt', -3);
        add(X, want, Z, skin, -3);
    }
    steps.forEach((s, k) => {
        add(s.x, s.y, s.z, P.path[k % P.path.length], 8400);
        for (let y = s.y - 1; y > h[I(s.x, s.z)]; y--) add(s.x, y, s.z, 'dirt', 8350);
        for (let y = s.y + 1; y <= s.y + 3; y++) add(s.x, y, s.z, 'air', 8300, { natural: true });
        if (s.down) { out.pop(); out.pop(); out.pop(); add(s.x, s.y + 1, s.z, P.step, 8500, { facing: OPPOSITE[door.facing] }); add(s.x, s.y + 2, s.z, 'air', 8300, { natural: true }); add(s.x, s.y + 3, s.z, 'air', 8300, { natural: true }); }
    });
    return { origin, ground: out };
}
