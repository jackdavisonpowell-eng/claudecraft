// Makes a build look as if the land was there first. Only the ground under a building is leveled, everything else keeps
// its shape, its soil and its plants, and the trees that had to go stand close to the walls again: the same trees, moved.
// Pure planning: all coordinates are those of the map (0 to size - 1), y is the y of the world.
import { rng } from './details.js';

const LOG = /_log$|_wood$|mushroom_stem|mangrove_roots/, LEAF = /_leaves$|^vine$|bee_nest|shroomlight|mushroom_block|^cocoa$/;
const PLANT = /^(short_grass|tall_grass|fern|large_fern|bush|firefly_bush|leaf_litter|dead_bush|sweet_berry_bush|azalea|flowering_azalea|moss_carpet|pink_petals|wildflowers|melon|pumpkin|snow|dandelion|poppy|blue_orchid|allium|azure_bluet|.*_tulip|oxeye_daisy|cornflower|lily_of_the_valley|sunflower|lilac|rose_bush|peony|brown_mushroom|red_mushroom|.*_dry_grass|bamboo|cactus)$/;
const SOIL = /^(grass_block|dirt|coarse_dirt|podzol|rooted_dirt|moss_block|mycelium|mud)$/;
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]], OPEN = /^(air|water|lava)$/;
const GROWN = /sapling|propagule|vine|moss|lichen|lily_pad|kelp|seagrass|sea_pickle|coral|sugar_cane|dripleaf|dripstone|roots|blossom|torchflower|pitcher|resin|cobweb|bubble_column|water|lava|ice$|snow|eyeblossom|nest|cactus_flower|magma_block|obsidian/;
// did somebody make this? Temples, villages, a house a player built himself: the survey looks through them to the ground
export const made = name => !!name && !LOG.test(name) && !LEAF.test(name) && !PLANT.test(name) && (/^mossy_|carpet$/.test(name) && name !== 'moss_carpet' || !GROWN.test(name));
const key = (x, y, z) => `${x},${y},${z}`;

// soft bumps between -1 and 1, so that no border is a straight line
function bumps(seed, step) {
    const at = (a, b) => rng(`${seed}:${a}:${b}`)() * 2 - 1, kept = new Map(), node = (a, b) => { const k = `${a},${b}`; if (!kept.has(k)) kept.set(k, at(a, b)); return kept.get(k); }, ease = t => t * t * (3 - 2 * t);
    return (x, z) => { const a = Math.floor(x / step), b = Math.floor(z / step), u = ease(x / step - a), v = ease(z / step - b); return (node(a, b) * (1 - u) + node(a + 1, b) * u) * (1 - v) + (node(a, b + 1) * (1 - u) + node(a + 1, b + 1) * u) * v; };
}

// how far every column is from the marked ones
export function distances(mark, size, most = 40) {
    const d = new Float32Array(size * size).fill(most), I = (x, z) => x * size + z;
    for (let i = 0; i < d.length; i++) if (mark[i]) d[i] = 0;
    const pass = (from, to, by) => { for (let x = from; x !== to; x += by) for (let z = from; z !== to; z += by) for (const [a, b, c] of [[by, 0, 1], [0, by, 1], [by, by, 1.414], [-by, by, 1.414], [by, -by, 1.414]]) { const p = x - a, q = z - b; if (p >= 0 && q >= 0 && p < size && q < size) d[I(x, z)] = Math.min(d[I(x, z)], d[I(p, q)] + c); } };
    for (let n = 0; n < 2; n++) { pass(0, size, 1); pass(size - 1, -1, -1); }
    return d;
}

// what nobody can walk to from outside without passing a marked column: a courtyard. Gaps up to 2 * gap wide count as closed
export function enclosed(mark, size, gap = 0) {
    const d = distances(mark, size), out = new Uint8Array(size * size), queue = [], I = (x, z) => x * size + z;
    const go = (x, z) => { if (x < 0 || z < 0 || x >= size || z >= size) return; const i = I(x, z); if (out[i] || d[i] <= gap) return; out[i] = 1; queue.push([x, z]); };
    for (let k = 0; k < size; k++) { go(k, 0); go(k, size - 1); go(0, k); go(size - 1, k); }
    for (let n = 0; n < queue.length; n++) for (const [a, b] of SIDES) go(queue[n][0] + a, queue[n][1] + b);
    const far = distances(out, size);
    return out.map((o, i) => (o || mark[i] || far[i] <= gap + 1 ? 0 : 1));
}

// the height of the closest marked column, for every column
function nearest(mark, value, size) {
    const out = Int16Array.from(value), seen = Uint8Array.from(mark), queue = [];
    for (let i = 0; i < seen.length; i++) if (seen[i]) queue.push(i);
    for (let n = 0; n < queue.length; n++) { const i = queue[n], x = Math.floor(i / size), z = i % size; for (const [a, b] of SIDES) { const p = x + a, q = z + b, k = p * size + q; if (p < 0 || q < 0 || p >= size || q >= size || seen[k]) continue; seen[k] = 1; out[k] = out[i]; queue.push(k); } }
    return out;
}

// The height every column gets. Under a building it is `Y`; away from it the land may differ from that more and more, so a
// slope is gentle at the wall, steeper further out, and most of the land is not touched at all.
export function shape({ map, flat, Y, level = null, seed, skip = () => false }) {
    const { size, h, top, water } = map, d = distances(flat, size), bump = bumps(seed, 5), fine = bumps(`${seed}f`, 2.3), goal = Int16Array.from(h), lv = level ? nearest(flat, level, size) : null;
    for (let x = 0; x < size; x++) for (let z = 0; z < size; z++) {
        const i = x * size + z;
        const Y_ = lv ? lv[i] : Y;
        if (flat[i]) { goal[i] = Y_; continue; }
        if (!top[i] || water[i] || skip(x, z)) continue;
        const far = Math.max(0, d[i] - 0.6 + bump(x, z) * 1.6 + fine(x, z) * 0.5), room = Math.floor(0.5 * far + 0.06 * far * far);
        goal[i] = Math.max(Y_ - room, Math.min(Y_ + room, h[i]));
    }
    return goal;
}

// round distances to the marked columns
function around(mark, size) {
    const d = new Float32Array(size * size).fill(999); for (let i = 0; i < d.length; i++) if (mark[i]) d[i] = 0;
    const go = (x, z, l) => { const i = x * size + z; for (const [a, b, c] of l) { const p = x + a, q = z + b; if (p >= 0 && q >= 0 && p < size && q < size && d[p * size + q] + c < d[i]) d[i] = d[p * size + q] + c; } }, s = 1.41;
    for (let x = 0; x < size; x++) for (let z = 0; z < size; z++) go(x, z, [[-1, 0, 1], [0, -1, 1], [-1, -1, s], [-1, 1, s]]);
    for (let x = size - 1; x >= 0; x--) for (let z = size - 1; z >= 0; z--) go(x, z, [[1, 0, 1], [0, 1, 1], [1, 1, s], [1, -1, s]]);
    return d;
}

// The painter's way: the land swells and sinks softly towards what stands on it, over a long distance and without one
// straight line. `groups` = [{ mark, base }]: what stands on one level; `cap` = how high the ground may come under a bridge or an overhang.
export function soften({ map, groups, cap, seed, skip = () => false }) {
    const { size, h, top, water } = map, n = size * size, goal = Int16Array.from(h), lie = Float32Array.from(h), wide = bumps(`${seed}w`, 13), bump = bumps(seed, 6), fine = bumps(`${seed}f`, 3), ds = groups.map(g => around(g.mark, size));
    const theirs = new Uint8Array(n), edge = new Uint8Array(n); for (let x = 0; x < size; x++) for (let z = 0; z < size; z++) { if (skip(x, z)) theirs[x * size + z] = 1; if (!x || !z || x === size - 1 || z === size - 1) edge[x * size + z] = 1; }
    const dt = around(theirs, size), de = around(edge, size), dw = around(water, size), lift = groups.map(g => { let s = 0, c = 0; for (let i = 0; i < n; i++) if (g.mark[i] && top[i] && !water[i]) { s += Math.abs(g.base - h[i]); c++; } return c ? s / c : 0; });
    for (let x = 0; x < size; x++) for (let z = 0; z < size; z++) {
        const i = x * size + z;
        let on = -1, sum = 0, all = 0, fall = 0;
        for (const [k, g] of groups.entries()) {
            const d = ds[k][i];
            if (!d) { on = k; break; }
            const reach = Math.min(32, 10 + 3.1 * Math.max(lift[k], Math.abs(g.base - h[i]) * 0.8)) * (1 + 0.3 * wide(x, z)), t = Math.max(0, 1 - Math.max(0, d - 1 - bump(x, z) * 1.2) / reach), f = t * t * (3 - 2 * t), w = 1 / (d + 0.4) ** 2.4;
            sum += g.base * w; all += w; fall = Math.max(fall, f);
        }
        if (on >= 0) { goal[i] = groups[on].base; lie[i] = goal[i]; continue; }
        if (!top[i] || water[i] || theirs[i] || !fall) continue;
        fall *= Math.min(1, dt[i] / 7) * Math.min(1, de[i] / 6) * Math.min(1, dw[i] / 4);
        lie[i] = h[i] * (1 - fall) + sum / all * fall + (bump(x, z) * 0.9 + fine(x, z) * 0.35) * 4 * fall * (1 - fall);
    }
    // what is left of single steps and needles goes
    const still = i => theirs[i] || water[i] || !top[i] || groups.some(g => g.mark[i]);
    for (let t = 0; t < 3; t++) { const was = Float32Array.from(lie); for (let x = 1; x < size - 1; x++) for (let z = 1; z < size - 1; z++) { const i = x * size + z; if (lie[i] === h[i] || still(i)) continue; let s = was[i] * 2, c = 2; for (const [a, b] of SIDES) { const j = i + a * size + b; if (top[j]) { s += was[j]; c++; } } lie[i] = s / c; } }
    for (let i = 0; i < n; i++) if (!groups.some(g => g.mark[i])) goal[i] = Math.min(Math.round(lie[i]), Math.max(cap[i], Math.min(h[i], cap[i])));
    return goal;
}

// Every tree with all that belongs to it. `cellAt(x, y, z)` gives { name, state } or null
export function trees(cellAt, map) {
    const { size, h, tree } = map, I = (x, z) => x * size + z, inside = (x, z) => x >= 0 && z >= 0 && x < size && z < size, owner = new Map(), list = [], queue = [];
    for (let x = 0; x < size; x++) for (let z = 0; z < size; z++) {
        const g = h[I(x, z)];
        if (tree[I(x, z)] !== 1 || !LOG.test(cellAt(x, g + 1, z)?.name || '') || owner.has(key(x, g + 1, z))) continue;
        const t = { id: list.length, cells: [], x, y: g, z, foot: [] }, stack = [[x, g + 1, z]];
        owner.set(key(x, g + 1, z), t);
        while (stack.length && t.cells.length < 500) {
            const [a, b, c] = stack.pop(), cell = cellAt(a, b, c);
            t.cells.push([a, b, c, cell]);
            queue.push([a, b, c, 0, t]);
            if (b === h[I(a, c)] + 1) t.foot.push([a, c]);
            for (let i = -1; i <= 1; i++) for (let j = 0; j <= 1; j++) for (let k = -1; k <= 1; k++) { // up and sideways: the roots of a neighbour are not a way over
                const p = a + i, q = b + j, r = c + k, n = key(p, q, r);
                if (!inside(p, r) || owner.has(n) || !LOG.test(cellAt(p, q, r)?.name || '') || (!j && q <= h[I(p, r)] + 1 && Math.hypot(p - x, r - z) > 1.5)) continue;
                owner.set(n, t);
                stack.push([p, q, r]);
            }
        }
        list.push(t);
    }
    for (let n = 0; n < queue.length; n++) { // a leaf goes with the nearest trunk
        const [a, b, c, d, t] = queue[n];
        if (d >= 8) continue;
        for (const [i, j, k] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
            const p = a + i, q = b + j, r = c + k, m = key(p, q, r);
            if (!inside(p, r) || owner.has(m)) continue;
            const cell = cellAt(p, q, r);
            if (!LEAF.test(cell?.name || '')) continue;
            owner.set(m, t);
            t.cells.push([p, q, r, cell]);
            queue.push([p, q, r, d + (cell.name === 'vine' && j === -1 ? 0 : 1), t]); // a vine can hang down a long way
        }
    }
    for (const t of list) { t.reach = Math.max(...t.cells.map(([a, , c]) => Math.max(Math.abs(a - t.x), Math.abs(c - t.z)))); t.whole = t.cells.every(([a, , c]) => a > 0 && c > 0 && a < size - 1 && c < size - 1); }
    return list;
}

// The earth that has to move. `roof(x, z)` is how high above the ground a building needs the air on a flat column.
// Gives the blocks to lay, the trees that cannot stay where they are, and the trees that only go up or down with their ground.
export function earthwork({ map, cellAt, goal, flat, roof, noTree, forest }) {
    const { size, h, top, water } = map, I = (x, z) => x * size + z, out = new Map(), put = (x, y, z, block, phase) => out.set(key(x, y, z), { x, y, z, block, phase }), gone = [], moved = [];
    for (const t of forest) {
        const lost = t.foot.some(([a, c]) => flat[I(a, c)] || noTree[I(a, c)]), by = goal[I(t.x, t.z)] - h[I(t.x, t.z)];
        if (!lost && !by && !t.foot.some(([a, c]) => goal[I(a, c)] !== h[I(a, c)])) continue;
        for (const [a, b, c] of t.cells) put(a, b, c, 'air', 0);
        if (lost) for (const [a, c] of t.foot) if (top[I(a, c)] === 'dirt') put(a, h[I(a, c)], c, 'grass_block', 2); // no bare spot where the trunk was
        (lost ? gone : moved).push(lost ? t : { tree: t, by });
    }
    for (let x = 0; x < size; x++) for (let z = 0; z < size; z++) {
        const i = I(x, z), was = h[i], to = goal[i], skin = top[i];
        if (!skin || (!flat[i] && to === was)) continue;
        if (water[i]) { // a foundation of what the shore is made of, not a green plate
            let shore = null;
            for (let r = 1; r < 16 && !shore; r++) for (const [a, b] of [[r, 0], [-r, 0], [0, r], [0, -r], [r, r], [-r, -r], [r, -r], [-r, r]]) { const p = x + a, q = z + b; if (p >= 0 && q >= 0 && p < size && q < size && !water[I(p, q)] && top[I(p, q)]) { shore = top[I(p, q)]; break; } }
            put(x, to - 1, z, 'stone', 0); put(x, to, z, !shore || /^(sand|red_sand|gravel)$/.test(shore) ? 'stone' : shore, 2); continue;
        }
        if (out.get(key(x, was, z))?.block === 'grass_block' && to !== was) out.delete(key(x, was, z));
        const under = /sand$/.test(skin) ? skin.replace('sand', 'sandstone') : /sandstone|terracotta|stone|gravel|clay|mud|snow/.test(skin) ? skin : 'dirt';
        for (let y = was; y < to; y++) put(x, y, z, under, 0);
        if (to !== was) put(x, to, z, skin, 2);
        for (let y = to + 1; y <= was; y++) put(x, y, z, 'air', 1);
        for (let y = Math.max(was, to) + 1, c; (c = cellAt(x, y, z)) && !LOG.test(c.name) && !LEAF.test(c.name); y++) put(x, y, z, 'air', 1); // what grew there
        if (flat[i]) for (let y = to + 1; y <= to + roof(x, z); y++) if (cellAt(x, y, z)) put(x, y, z, 'air', 1); // branches of trees that stay
    }
    return { ground: [...out.values()], gone, moved };
}

// The plants come back when everything stands. `want` is the finished plan (key -> { block, facing, half }) without the earth,
// `keep` columns stay clear of trees. Gives what to plant, bottom up, and what still has to go from in front of the doors.
export function regrow({ map, cellAt, goal, flat, want, gone, moved, forest, noTree, seed, bare = () => false }) {
    const { size, h, top, water } = map, I = (x, z) => x * size + z, rand = rng(`${seed}grow`), inside = (x, z) => x >= 1 && z >= 1 && x < size - 1 && z < size - 1;
    const built = new Uint8Array(size * size), roof = new Int16Array(size * size).fill(-99), doors = [];
    for (const [k, w] of want) {
        if (w.block === 'air') continue;
        const [x, y, z] = k.split(',').map(Number);
        if (x < 0 || z < 0 || x >= size || z >= size) continue;
        built[I(x, z)] = 1;
        roof[I(x, z)] = Math.max(roof[I(x, z)], y);
        if (/_door$/.test(w.block) && Math.abs(y - goal[I(x, z)]) <= 3) doors.push([x, y, z, w.facing]);
    }
    const closed = enclosed(built, size), wild = i => !built[i] && !closed[i] && !water[i] && top[i], near = distances(built, size);
    // the way to a door stays open
    const way = new Uint8Array(size * size);
    for (const [x, y, z, facing] of doors) for (const [a, b] of /east|west/.test(facing) ? [[1, 0], [-1, 0]] : [[0, 1], [0, -1]]) {
        const steps = Array.from({ length: 9 }, (_, n) => [x + a * (n + 1), z + b * (n + 1)]).filter(([p, q]) => inside(p, q));
        if (steps.length < 9 || steps.filter(([p, q]) => wild(I(p, q))).length < 5) continue; // that side is indoors
        for (let n = 0; n < 18; n++) for (let s = -2 - (n >> 1); s <= 2 + (n >> 1); s++) { // and wider further out, so the front can be seen
            const p = x + a * (n + 1) + b * s, q = z + b * (n + 1) + a * s;
            if (inside(p, q) && wild(I(p, q))) way[I(p, q)] = Math.max(way[I(p, q)], n < 9 && Math.abs(s) <= 2 ? 2 : 1);
        }
    }
    const green = new Map(), clear = new Set(), taken = [], ok = (x, y, z) => { // never in a building, never against its walls, over a roof with some room
        if (!inside(x, z)) return false;
        const i = I(x, z);
        if (closed[i] || (way[i] === 2 && y <= goal[i] + 4)) return false;
        for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) { const q = I(x + a, z + c); if (built[q] && y <= roof[q] + 2) return false; }
        return true;
    };
    const lay = (x, y, z, cell) => { const k = key(x, y, z); if (!green.has(k) || LOG.test(cell.name)) green.set(k, { x, y, z, ...cell, state: cell.state.replace('persistent=false', 'persistent=true') }); };
    const stand = (t, dx, dy, dz) => { // the same tree in another place, or not at all when too little of it fits
        const cells = t.cells.map(([a, b, c, cell]) => [a + dx, b + dy, c + dz, cell]), fit = cells.filter(([a, b, c]) => ok(a, b, c));
        if (cells.some(([a, b, c, cell]) => LOG.test(cell.name) && !ok(a, b, c)) || fit.length < cells.length * 0.7) return false;
        for (const [a, b, c, cell] of fit) if (b > goal[I(a, c)]) lay(a, b, c, cell);
        for (const [a, c] of t.foot) for (let y = goal[I(a + dx, c + dz)] + 1; y <= t.y + dy; y++) lay(a + dx, y, c + dz, t.cells[0][3]); // no root hangs in the air
        taken.push([t.x + dx, t.z + dz]);
        return true;
    };
    const lost = new Set([...gone, ...moved.map(m => m.tree)]), homeless = [...gone];
    for (const t of forest) if (!lost.has(t)) {
        if (t.foot.some(([a, c]) => way[I(a, c)] === 2 || (way[I(a, c)] && t.reach > 2))) { for (const [a, b, c] of t.cells) clear.add(key(a, b, c)); homeless.push(t); } else taken.push([t.x, t.z]);
    }
    for (const { tree, by } of moved) if (!stand(tree, 0, by, 0)) homeless.push(tree);
    // as close together as they were
    const gaps = forest.map(t => Math.min(99, ...forest.filter(o => o !== t).map(o => Math.hypot(o.x - t.x, o.z - t.z)))).sort((a, b) => a - b), gap = Math.max(4, (gaps[gaps.length >> 1] || 5) * 1.5);
    const spots = [];
    for (let x = 2; x < size - 2; x++) for (let z = 2; z < size - 2; z++) { const i = I(x, z); if (wild(i) && !way[i] && !noTree[i] && near[i] >= 2 && near[i] <= 14 && (flat[i] || SOIL.test(top[i])) && !bare(x, z)) spots.push([x, z, near[i] * (0.6 + rand() * 0.8)]); }
    spots.sort((a, b) => a[2] - b[2]); // the walls first
    // not all of them: the building should look out of the green, not drown in it. Mostly small ones, the giants stay where they always were
    let planted = 0;
    const most = Math.ceil(homeless.length * 0.45);
    for (const t of homeless.filter(q => q.whole && q.reach <= 5).map(q => [q.reach + rand() * 3, q]).sort((a, b) => a[0] - b[0]).map(q => q[1])) if (planted < most) for (let n = 0; n < spots.length; n++) {
        const [x, z] = spots[n];
        if (near[I(x, z)] < Math.min(6, t.reach + 1) || taken.some(([a, b]) => Math.hypot(a - x, b - z) < gap)) continue;
        if (Math.max(...t.foot.map(([a, c]) => Math.abs((goal[I(a + x - t.x, c + z - t.z)] ?? -99) - goal[I(x, z)]))) > 2) continue;
        if (stand(t, x - t.x, goal[I(x, z)] - t.y, z - t.z)) { planted++; break; }
    }
    // low plants where they always were, at the height of the ground now
    let plants = 0;
    for (let x = 1; x < size - 1; x++) for (let z = 1; z < size - 1; z++) {
        const i = I(x, z);
        if (!wild(i) || noTree[i] || (goal[i] === h[i] && !flat[i]) || green.has(key(x, goal[i] + 1, z))) continue;
        const stack = [];
        for (let y = h[i] + 1, c; stack.length < 14 && (c = cellAt(x, y, z)) && PLANT.test(c.name); y++) stack.push(c);
        if (way[i] === 2 && stack.length > 1) continue;
        stack.forEach((c, n) => { if (!green.has(key(x, goal[i] + 1 + n, z))) { lay(x, goal[i] + 1 + n, z, c); plants++; } });
    }
    // vines on the walls, only where the land has vines
    let vines = 0;
    const lush = forest.filter(t => t.cells.some(c => c[3].name === 'vine')).length / Math.max(1, forest.length), patch = bumps(`${seed}v`, 4);
    if (lush > 0.1) for (const [k, w] of want) {
        if (OPEN.test(w.block) || w.half || w.axis === undefined && /stairs|slab|fence|wall|door|glass|pane|bars|lantern|torch|banner|leaves|carpet|bed$|chest|sign|plate|button|rod|head|candle|ladder|lamp|light/.test(w.block)) continue;
        const [x, y, z] = k.split(',').map(Number);
        for (const [a, b, side] of [[1, 0, 'west'], [-1, 0, 'east'], [0, 1, 'north'], [0, -1, 'south']]) {
            const p = x + a, q = z + b;
            if (!inside(p, q) || !wild(I(p, q)) || way[I(p, q)] || want.has(key(p, y, q)) || y <= goal[I(p, q)] || patch(p + q * 0.37 + y * 0.12, q - p * 0.37) < 0.42 || rand() < 0.25) continue;
            const v = key(p, y, q);
            if (!green.has(v)) { green.set(v, { x: p, y, z: q, name: 'vine', state: `vine[${side}=true]` }); vines++; }
        }
    }
    const rank = c => (LOG.test(c.name) ? 0 : c.name === 'vine' ? 3 : LEAF.test(c.name) ? 1 : 2);
    return { green: [...green.values()].sort((a, b) => rank(a) - rank(b) || (rank(a) === 3 ? b.y - a.y : a.y - b.y)), clear: [...clear], planted, plants, vines, homeless: homeless.length };
}

// A part that is only the ground between the others: paths, lamps, boulders. What is plain grass in it is left out, the land
// has that already, and the rest follows the land up and down. `rise(x, z)` is how much higher the land is there than Y, null over water.
const MEADOW = /^(grass_block|dirt|podzol|moss_block|mycelium)$/;
export const isYard = (p, parts) => !p.machine && !p.y && p.size[1] <= 5 && parts.some(o => o !== p && o.size[0] * o.size[2] < p.size[0] * p.size[2] && o.at[0] + o.size[0] / 2 > p.at[0] && o.at[0] + o.size[0] / 2 < p.at[0] + p.size[0] && o.at[1] + o.size[2] / 2 > p.at[1] && o.at[1] + o.size[2] / 2 < p.at[1] + p.size[2]);
export const paving = cells => { const out = new Set(), high = new Set(cells.filter(c => c.y > 0 && c.block !== 'air' && !PLANT.test(c.block)).map(c => `${c.x},${c.z}`)); for (const c of cells) if (c.y <= 0 && c.block !== 'air' && (!MEADOW.test(c.block) || high.has(`${c.x},${c.z}`))) out.add(`${c.x},${c.z}`); for (const k of high) out.add(k); return out; };
export function drape(cells, rise) {
    const own = cells.filter(c => !(c.y === 0 && MEADOW.test(c.block)) && rise(c.x, c.z) !== null), solid = new Map(own.filter(c => c.y > 0 && c.block !== 'air').map(c => [key(c.x, c.y, c.z), c])), lift = new Map();
    for (const [k, c] of solid) { // a lamp post or a boulder goes up as one piece, a long fence follows the ground
        if (lift.has(k)) continue;
        const group = [c], seen = new Set([k]);
        for (let n = 0; n < group.length; n++) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let d = -1; d <= 1; d++) { const q = key(group[n].x + a, group[n].y + b, group[n].z + d); if (!seen.has(q) && solid.has(q)) { seen.add(q); group.push(solid.get(q)); } }
        const wide = Math.max(...group.map(g => g.x)) - Math.min(...group.map(g => g.x)) > 9 || Math.max(...group.map(g => g.z)) - Math.min(...group.map(g => g.z)) > 9, low = Math.min(...group.map(g => g.y)), by = wide ? null : Math.min(...group.filter(g => g.y === low).map(g => rise(g.x, g.z)));
        for (const g of group) lift.set(key(g.x, g.y, g.z), by ?? rise(g.x, g.z));
    }
    return own.map(c => ({ ...c, y: c.y + (lift.get(key(c.x, c.y, c.z)) ?? rise(c.x, c.z)) }));
}
