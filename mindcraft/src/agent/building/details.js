// The small things that make a building look lived in: beams, shutters, sills, roof trim, chimneys, worn stone, bushes.
// Works on the cells of a finished drawing (design.js expand) and never touches a world. Creative building uses it;
// survival building does not, because every extra kind of block is another trip for the bot.
const DIRS = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };
const FACINGS = Object.keys(DIRS);
const OPPOSITE = { north: 'south', south: 'north', east: 'west', west: 'east' };
const LEFT = { north: 'west', west: 'south', south: 'east', east: 'north' };
const key = (x, y, z) => `${x},${y},${z}`;
const isWindow = b => /glass|pane|iron_bars/.test(b);
const isDoor = b => /door$/.test(b) && !/trapdoor$/.test(b);
const WOODS = /^(?:stripped_)?(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|pale_oak|crimson|warped|bamboo)_/;

// repeatable randomness: the same building always weathers the same way
export function rng(seed) {
    let h = 2166136261;
    for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}

// what a wall block turns into here and there
const WORN = {
    stone_bricks: ['cracked_stone_bricks', 'mossy_stone_bricks', 'andesite', 'stone'], cobblestone: ['mossy_cobblestone', 'andesite', 'stone'],
    deepslate_bricks: ['cracked_deepslate_bricks', 'deepslate_tiles', 'polished_deepslate'], deepslate_tiles: ['cracked_deepslate_tiles', 'deepslate_bricks'],
    cobbled_deepslate: ['deepslate', 'polished_deepslate'], bricks: ['granite', 'terracotta'], sandstone: ['cut_sandstone', 'smooth_sandstone'], smooth_sandstone: ['sandstone', 'cut_sandstone'],
    red_sandstone: ['cut_red_sandstone', 'smooth_red_sandstone'], mud_bricks: ['packed_mud', 'packed_mud'], polished_andesite: ['andesite'], polished_blackstone_bricks: ['cracked_polished_blackstone_bricks', 'blackstone'],
    white_terracotta: ['white_concrete', 'smooth_sandstone'], calcite: ['diorite', 'white_terracotta'], tuff_bricks: ['tuff', 'polished_tuff'], prismarine_bricks: ['prismarine'], dark_prismarine: ['prismarine_bricks'], quartz_block: ['smooth_quartz', 'quartz_bricks'], quartz_bricks: ['quartz_block', 'smooth_quartz'],
};

// The door people come in by: { x, z, facing } with facing pointing out of the building.
export function frontDoor(d, outdoors) {
    const depth = d.plans[0].length, width = d.plans[0][0].length, found = [];
    d.plans[0].forEach((row, z) => [...row].forEach((ch, x) => {
        if (!isDoor(d.columns[ch]?.[0]?.block || '')) return;
        for (const f of FACINGS) { const [dx, dz] = DIRS[f]; if (outdoors(0, x + dx, z + dz)) found.push({ x, z, facing: f, score: Math.abs(f === 'north' || f === 'south' ? x - width / 2 : z - depth / 2) - (d.plans[0][z + dz]?.[x + dx] === '_' ? 6 : 0) }); }
    }));
    return found.sort((a, b) => a.score - b.score)[0] || null;
}

// Adds to and changes `cells` in place. `house` = { cells, open, width, depth, floors }.
export function decorate(d, house, { wood = 'oak', seed = d.title, bush = null } = {}) {
    const { cells, open, floors } = house, rand = rng(seed), want = new Set(d.details || []);
    const asks = (...words) => words.some(w => [...want].some(t => t.includes(w)));
    const at = (x, y, z) => cells.get(key(x, y, z)), free = (x, y, z) => !cells.has(key(x, y, z)) && !open.has(key(x, y, z));
    const put = (x, y, z, c) => { if (free(x, y, z)) { cells.set(key(x, y, z), { x, y, z, deco: true, ...c }); return true; } return false; };
    const all = [...cells.values()];
    const count = (test, name = c => c.block) => { const n = {}; for (const c of all) if (test(c)) n[name(c)] = (n[name(c)] || 0) + 1; return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0]; };
    const frame = count(c => /log$|_wood$/.test(c.block) && !c.roof);
    const wall = count(c => !c.roof && c.y > 0 && !/log$|door|stairs|slab|fence|pane|glass|bed$|chest|barrel|torch|lantern|carpet|shelf|table|furnace|smoker|ladder/.test(c.block));
    const roofStairs = d.roof?.stairs || 'stairs';
    const timber = frame?.match(WOODS)?.[1] || roofStairs.match(WOODS)?.[1] || wood;
    const edge = c => FACINGS.filter(f => free(c.x + DIRS[f][0], c.y, c.z + DIRS[f][1]));

    // no blank walls: a wall of nothing but logs becomes timber framing, and a long stretch without windows gets some
    const solid = c => !!c && !c.roof && !c.deco && !/door|stairs|slab|fence|pane|glass|bars|bed$|chest|torch|lantern|carpet|ladder|campfire|leaves|trapdoor|button|_wall$/.test(c.block);
    const infill = wall || (frame ? `${timber}_planks` : null);
    for (const y0 of floors) for (const f of FACINGS) {
        const [dx, dz] = DIRS[f], lines = new Map();
        for (const c of all) {
            if (c.y !== y0 + 2 || c.roof || c.deco || !free(c.x + dx, c.y, c.z + dz) || !(solid(c) || isWindow(c.block) || isDoor(c.block))) continue;
            const k = dx ? c.x : c.z;
            if (!lines.has(k)) lines.set(k, []);
            lines.get(k).push(c);
        }
        for (const line of lines.values()) {
            const pos = c => (dx ? c.z : c.x);
            line.sort((p, q) => pos(p) - pos(q));
            for (let i = 0, j; i < line.length; i = j) {
                for (j = i + 1; j < line.length && pos(line[j]) === pos(line[j - 1]) + 1;) j++;
                const run = line.slice(i, j);
                if (run.length < 4) continue;
                const inside = (c, y) => open.has(key(c.x - dx, y, c.z - dz)), up = (c, y) => at(c.x, y, c.z), log = c => /log$|_wood$/.test(c?.block || '');
                // the framing
                if (infill) for (let p = 0, q; p < run.length; p = q) {
                    for (q = p + 1; q < run.length && log(run[p]) && log(run[q]);) q++;
                    if (q - p < 4) continue;
                    for (let k = p + 1; k < q - 1; k++) {
                        if ((k - p) % 4 === 0 && q - 1 - k > 1 || edge(run[k]).length > 1) continue;
                        for (let y = y0 + 1; y < y0 + 5; y++) { const c = up(run[k], y); if (log(c) && !c.roof) { c.block = infill; delete c.axis; } }
                    }
                }
                // the windows
                let last = -2;
                for (let k = 1; k < run.length - 1; k++) {
                    if (!solid(run[k])) { last = k; continue; }
                    const next = run.findIndex((c, m) => m > k && !solid(c)), room = next < 0 || next - k >= 3;
                    if (k - last < 4 || !room || log(run[k]) || edge(run[k]).length > 1) continue;
                    const pair = [y0 + 2, y0 + 3].map(y => up(run[k], y));
                    if (!pair.every(c => c && solid(c) && inside(c, c.y) && free(c.x + dx, c.y, c.z + dz))) continue;
                    for (const c of pair) { c.block = 'glass_pane'; delete c.axis; }
                    last = k;
                }
            }
        }
    }

    // a beam or stone course where one storey ends and the next begins, instead of floorboards showing in the wall
    for (const y of floors.slice(1)) for (const c of all) {
        if (c.y !== y || c.roof || !/planks|slab|stone|bricks|deepslate|terracotta|concrete|sandstone/.test(c.block)) continue;
        const out = edge(c);
        if (!out.length) continue;
        const below = at(c.x, y - 1, c.z), above = at(c.x, y + 1, c.z);
        if (!below && !above) continue; // a balcony keeps its boards
        if (frame) Object.assign(c, { block: frame, axis: /north|south/.test(out[0]) ? 'x' : 'z' });
        else if (wall) c.block = wall;
    }

    // windows: shutters on both sides, a sill underneath
    const shutters = asks('shutter'), boxes = asks('flower', 'planter', 'box');
    for (const c of all) {
        if (!isWindow(c.block) || c.roof) continue;
        for (const f of edge(c)) {
            const [dx, dz] = DIRS[f], side = DIRS[LEFT[f]];
            if (shutters) for (const s of [-1, 1]) {
                const n = at(c.x + side[0] * s, c.y, c.z + side[1] * s);
                if (n && !isWindow(n.block) && !isDoor(n.block)) put(c.x + dx + side[0] * s, c.y, c.z + dz + side[1] * s, { block: `${timber}_trapdoor`, facing: f, open: true });
            }
            const under = at(c.x, c.y - 1, c.z);
            if (under && !isWindow(under.block) && c.y > 1) {
                if (boxes && rand() < 0.8) {
                    if (put(c.x + dx, c.y - 1, c.z + dz, { block: 'rooted_dirt' })) {
                        cells.get(key(c.x + dx, c.y - 1, c.z + dz)).block = 'moss_block';
                        put(c.x + dx, c.y, c.z + dz, { block: ['poppy', 'cornflower', 'dandelion', 'azure_bluet', 'red_tulip', 'oxeye_daisy', 'allium'][Math.floor(rand() * 7)] });
                        put(c.x + 2 * dx, c.y - 1, c.z + 2 * dz, { block: `${timber}_trapdoor`, facing: f, open: true });
                    }
                } else if (wall && !/planks/.test(under.block)) put(c.x + dx, c.y - 1, c.z + dz, { block: roofStairs.includes('stairs') ? roofStairs : `${timber}_stairs`, facing: OPPOSITE[f], half: 'top' });
            }
        }
    }

    // the edge of a gable in another material
    const trim = d.roof?.trim || (frame && !roofStairs.includes(timber) ? `${timber}_stairs` : null);
    if (trim && /stairs$/.test(trim)) for (const c of all) if (c.roof && c.block === roofStairs && c.facing) {
        const s = DIRS[LEFT[c.facing]];
        for (const k of [-1, 1]) if (![-1, 0, 1].some(dy => at(c.x + s[0] * k, c.y + dy, c.z + s[1] * k)?.roof)) c.block = trim;
    }

    // a chimney through the roof, smoking
    if (asks('chimney', 'smoke')) {
        const heat = all.find(c => /furnace|smoker|campfire/.test(c.block) && c.y === 1);
        const tops = new Map();
        for (const c of all) if (c.roof && (!tops.has(`${c.x},${c.z}`) || tops.get(`${c.x},${c.z}`).y < c.y)) tops.set(`${c.x},${c.z}`, c);
        const peak = Math.max(...[...tops.values()].map(c => c.y)), spots = [...tops.values()].filter(c => c.y >= peak - 3 && c.y < peak);
        const spot = spots.sort((a, b) => (heat ? Math.hypot(a.x - heat.x, a.z - heat.z) - Math.hypot(b.x - heat.x, b.z - heat.z) : rand() - 0.5))[0];
        const stone = /brick|stone|deepslate|sandstone|tuff/.test(d.base?.block || '') ? d.base.block : 'bricks';
        if (spot) {
            for (let y = spot.y; y <= peak + 1; y++) cells.set(key(spot.x, y, spot.z), { x: spot.x, y, z: spot.z, block: stone, roof: true });
            cells.set(key(spot.x, peak + 2, spot.z), { x: spot.x, y: peak + 2, z: spot.z, block: 'campfire', roof: true });
        }
    }

    // light by every outside door, a banner above it on grand buildings
    for (const c of all) if (isDoor(c.block) && c.y === 1) for (const f of edge(c)) {
        const [dx, dz] = DIRS[f], side = DIRS[LEFT[f]];
        for (const s of [-1, 1]) { const n = at(c.x + side[0] * s, 2, c.z + side[1] * s); if (n && !isDoor(n.block) && !isWindow(n.block) && !/fence|torch/.test(n.block)) put(c.x + dx + side[0] * s, 2, c.z + dz + side[1] * s, { block: 'wall_torch', facing: f }); }
        if (asks('banner')) { const n = at(c.x, 4, c.z); if (n) put(c.x + dx, 4, c.z + dz, { block: 'red_wall_banner', facing: f }); }
    }

    // stone is never one even surface: worn blocks, more of them near the ground and in patches
    const patch = (x, y, z) => Math.sin(x * 0.9 + z * 0.4) + Math.sin(z * 1.1 - y * 0.7) + Math.sin(y * 0.8 + x * 0.3);
    for (const c of all) {
        const kinds = WORN[c.block];
        if (!kinds || c.axis) continue;
        const chance = (c.roof ? 0.06 : 0.12) + (c.y < 3 ? 0.1 : 0) + (patch(c.x, c.y, c.z) > 1 ? 0.16 : 0);
        if (rand() < chance) c.block = kinds[Math.floor(rand() * kinds.length)];
    }

    // green against the walls, so the building grows out of the ground
    if (bush) {
        const plans = d.plans[0], near = new Set();
        for (const c of all) if (c.y === 1 && !c.roof && !isDoor(c.block)) for (const f of edge(c)) near.add(`${c.x + DIRS[f][0]},${c.z + DIRS[f][1]}`);
        const doorways = all.filter(c => isDoor(c.block) && c.y === 1);
        for (const p of near) {
            const [x, z] = p.split(',').map(Number);
            if (plans[z]?.[x] === '_' || doorways.some(q => Math.hypot(q.x - x, q.z - z) < 3.2)) continue;
            if (patch(x * 1.7, 0, z * 1.7) > 0.5 && rand() < 0.65) { put(x, 1, z, { block: bush, ground: true }); if (rand() < 0.2) put(x, 2, z, { block: bush, ground: true }); }
        }
    }
    return house;
}

// Quarter turns clockwise seen from above, so any drawing can face any street.
export function rotate(house, turns) {
    let { cells, open, width, depth, floors } = house;
    const next = { north: 'east', east: 'south', south: 'west', west: 'north' };
    for (let n = 0; n < ((turns % 4) + 4) % 4; n++) {
        const turned = new Map(), opened = new Set(), d = depth;
        for (const c of cells.values()) { const q = { ...c, x: d - 1 - c.z, z: c.x }; if (c.facing) q.facing = next[c.facing]; if (c.axis) q.axis = c.axis === 'x' ? 'z' : c.axis === 'z' ? 'x' : c.axis; turned.set(key(q.x, q.y, q.z), q); }
        for (const k of open) { const [x, y, z] = k.split(',').map(Number); opened.add(key(d - 1 - z, y, x)); }
        [cells, open, width, depth] = [turned, opened, depth, width];
    }
    return { cells, open, width, depth, floors };
}
