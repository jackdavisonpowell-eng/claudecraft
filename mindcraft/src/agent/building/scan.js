// Blocks into words: reads any building that stands in the world, also one a player made by hand, as something a model can
// understand: storeys with floor plans, rooms and what is in them, materials, entrances, what is missing. It only reads.
const NATURAL = /^(air|cave_air|void_air|grass_block|dirt|coarse_dirt|rooted_dirt|podzol|mycelium|mud|stone|granite|diorite|andesite|deepslate|tuff|gravel|sand|red_sand|sandstone|clay|water|lava|bedrock|snow|snow_block|ice|short_grass|tall_grass|fern|large_fern|bush|vine|bamboo|cocoa|melon|pumpkin|sugar_cane|seagrass|tall_seagrass|kelp|kelp_plant|lily_pad|dead_bush|cactus|dirt_path|farmland|moss_block|moss_carpet|leaf_litter|poppy|dandelion|cornflower|oxeye_daisy|azure_bluet|allium|blue_orchid|.*_tulip|.*_leaves|.*_log|.*_sapling|.*_ore|sunflower|lilac|peony|rose_bush|wheat|carrots|potatoes|beetroots|bee_nest|brown_mushroom|red_mushroom|calcite|dripstone_block|pointed_dripstone|glow_lichen|firefly_bush|wildflowers|pink_petals)$/;
const THIN = /torch|lantern$|button|lever|_sign$|rail$|carpet$|pressure_plate|flower|tulip|daisy|bluet|allium|poppy|dandelion|orchid|cornflower|short_grass|fern|vine|ladder|banner|tripwire|redstone_wire|chain$|candle|_head$|_skull$|snow$|fence_gate$|^bell$|petals|litter/;
const WINDOW = /glass|iron_bars/, DOOR = /(?<!trap)door$|fence_gate$/, STEP = /stairs$|ladder$/, LIGHT = /torch|lantern|glowstone|shroomlight|froglight|candle|campfire|redstone_lamp|end_rod|jack_o/;
const THINGS = /chest$|barrel$|crafting_table|furnace$|smoker$|_bed$|^bed$|bookshelf$|lectern|anvil|enchanting_table|brewing_stand|cauldron|composter|loom|grindstone|stonecutter|smithing_table|cartography_table|fletching_table|jukebox|note_block|beacon|bell$|flower_pot|potted_|_head$|_skull$|banner$|campfire|carpet$|fence$|trapdoor$|_wall$|slab$|stairs$|ladder$|scaffolding|hopper|dispenser|dropper|lever|button|rail$|_sign$|shulker_box|cake|target|lodestone|respawn_anchor|conduit|chain$|hay_block|iron_bars|water_cauldron|pressure_plate|end_rod|armor_stand|item_frame|painting|decorated_pot/;
const SIDES = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };
const count = list => { const m = new Map(); for (const k of list) m.set(k, (m.get(k) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
const words = (list, n = 4) => list.slice(0, n).map(([k, v]) => `${k} ${v}`).join(', ');

// every block that hangs together with the one at `p`, without the ground it stands on. -> box or null
export function outline(nameAt, p, { most = 70 } = {}) {
    const made = (x, y, z) => { const b = nameAt(x, y, z); return b && !NATURAL.test(b); }, todo = [], seen = new Set(), box = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, z0: Infinity, z1: -Infinity };
    for (let r = 0; r < 14 && !todo.length; r++) for (let x = p.x - r; x <= p.x + r; x++) for (let z = p.z - r; z <= p.z + r; z++) for (let y = p.y + 1; y <= p.y + 5; y++) if (!todo.length && made(x, y, z) && made(x, y + 1, z)) todo.push([x, y, z]);
    if (!todo.length) return null;
    const ground = p.y;
    seen.add(todo[0].join());
    while (todo.length && seen.size < 60000) {
        const [x, y, z] = todo.pop();
        box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y); box.z0 = Math.min(box.z0, z); box.z1 = Math.max(box.z1, z);
        for (const [a, b, c] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
            const q = [x + a, y + b, z + c], k = q.join();
            if (seen.has(k) || q[1] < ground || Math.abs(q[0] - p.x) > most || Math.abs(q[2] - p.z) > most || !made(...q)) continue;
            seen.add(k);
            todo.push(q);
        }
    }
    return box;
}

// `nameAt(x, y, z)` -> block name or null for air, `propsAt` -> its states; box = { x0, x1, z0, z1, y0 (the ground it stands on), y1? }
export function scan(nameAt, box, { propsAt = () => ({}) } = {}) {
    const { x0, x1, z0, z1, y0 } = box, W = x1 - x0 + 1, D = z1 - z0 + 1, made = b => !!b && !NATURAL.test(b), solid = b => !!b && !THIN.test(b) && !/^(water|lava)$/.test(b);
    let top = box.y1 ?? y0;
    if (box.y1 === undefined) for (let y = y0 + 1, gap = 0; y < y0 + 110 && gap < 8; y++) { let any = false; for (let x = x0; x <= x1 && !any; x++) for (let z = z0; z <= z1 && !any; z++) any = made(nameAt(x, y, z)); if (any) { top = y; gap = 0; } else gap++; }
    const at = (x, y, z) => nameAt(x, y, z), H = top - y0, I = (x, z) => (x - x0) * D + z - z0;
    const high = new Array(W * D).fill(-1); // the highest built block of every column
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) for (let y = top; y > y0; y--) if (made(at(x, y, z)) && solid(at(x, y, z))) { high[I(x, z)] = y; break; }
    const tall = high.filter(h => h > y0 + 2), foot = new Set([...high.keys()].filter(i => high[i] > y0 + 2));
    if (foot.size < 4) return null;
    // indoors: something above, and a wall in at least three directions
    const walls = (x, y, z) => { let n = 0; for (const [dx, dz] of Object.values(SIDES)) for (let k = 1; k < 40; k++) { const a = x + dx * k, c = z + dz * k; if (a < x0 || a > x1 || c < z0 || c > z1) break; const b = at(a, y, c); if (solid(b) || DOOR.test(b || '')) { n++; break; } } return n; };
    const inside = (x, y, z) => high[I(x, z)] > y && walls(x, y + 1, z) >= 3 && [0, 1].every(k => { const b = at(x, y + k, z); return !solid(b) || (k === 0 && THINGS.test(b)); });
    const stand = new Map(); // y -> cells one can stand on, indoors
    for (let y = y0 + 1; y < top; y++) for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) if (foot.has(I(x, z)) && !solid(at(x, y, z)) && solid(at(x, y - 1, z)) && !THINGS.test(at(x, y - 1, z) || '') && inside(x, y, z)) { if (!stand.has(y)) stand.set(y, []); stand.get(y).push([x, z]); }
    const levels = [];
    for (const [y, cells] of [...stand].sort((a, b) => b[1].length - a[1].length)) if (cells.length >= 5 && levels.every(l => Math.abs(l - y) >= 3)) levels.push(y);
    levels.sort((a, b) => a - b);
    const storeys = levels.map((y, n) => {
        const next = levels[n + 1] ?? Math.min(top + 1, y + 5), free = new Set(), things = [], lights = [], legend = new Map(), rows = [];
        for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) if (inside(x, y, z)) free.add(`${x},${z}`);
        // rooms: what hangs together without going through a door
        const left = new Set(free), rooms = [];
        while (left.size) { const first = left.values().next().value, todo = [first], room = []; left.delete(first); while (todo.length) { const k = todo.pop(), [x, z] = k.split(',').map(Number); room.push([x, z]); for (const [dx, dz] of Object.values(SIDES)) { const q = `${x + dx},${z + dz}`; if (left.has(q) && !DOOR.test(at(x + dx, y, z + dz) || '')) { left.delete(q); todo.push(q); } } } if (room.length >= 3) rooms.push({ cells: room, things: [], light: 0 }); }
        rooms.sort((a, b) => b.cells.length - a.cells.length);
        const roomAt = new Map();
        rooms.forEach((r, i) => r.cells.forEach(([x, z]) => roomAt.set(`${x},${z}`, i)));
        for (let z = z0; z <= z1; z++) {
            let row = '';
            for (let x = x0; x <= x1; x++) {
                const b = at(x, y, z), u = at(x, y + 1, z), mine = roomAt.get(`${x},${z}`) ?? Object.values(SIDES).map(([dx, dz]) => roomAt.get(`${x + dx},${z + dz}`)).find(v => v !== undefined);
                for (let k = y; k < next - 1; k++) { const c = at(x, k, z); if (c && LIGHT.test(c) && mine !== undefined) { rooms[mine].light++; lights.push(c); } if (c && k < y + 3 && THINGS.test(c) && mine !== undefined && !(/slab$|stairs$/.test(c) && k > y) && !DOOR.test(c)) { rooms[mine].things.push(c); things.push(c); } }
                if (DOOR.test(b || '')) row += 'D'; else if (/ladder$/.test(b || '')) row += 'L';
                else if (solid(u) && WINDOW.test(u)) row += 'o'; else if (solid(u)) row += '#';
                else if (b && (THINGS.test(b) || (solid(b) && mine !== undefined))) { if (!legend.has(b)) legend.set(b, 'abcdefghijkmnpqrstuvwxyzABCEFGHIJKMNPQRSTUVWXYZ'[legend.size] || '?'); row += legend.get(b); } else if (free.has(`${x},${z}`)) row += '.'; else if (WINDOW.test(b || '')) row += 'o'; else if (solid(b)) row += '='; else row += ' ';
            }
            rows.push(row.trimEnd());
        }
        const up = rows.some(r => r.includes('L')) ? 'ladder' : things.some(t => /stairs$/.test(t)) && n < levels.length - 1 ? 'maybe stairs' : null;
        return { y, high: next - y - 1, area: free.size, rooms: rooms.map(r => ({ size: r.cells.length, at: [Math.round(r.cells.reduce((s, c) => s + c[0], 0) / r.cells.length), y, Math.round(r.cells.reduce((s, c) => s + c[1], 0) / r.cells.length)], things: count(r.things), lights: r.light })), plan: rows, legend: [...legend].map(([b, c]) => `${c} ${b}`), up, things: count(things) };
    });
    // outside: what each side is made of, doors, windows
    const sides = {}, doors = [];
    for (const [side, [dx, dz]] of Object.entries(SIDES)) {
        const skin = [], glass = new Set();
        for (let t = dx ? z0 : x0; t <= (dx ? z1 : x1); t++) for (let y = y0 + 1; y <= top; y++) {
            for (let k = 0; k < (dx ? W : D); k++) { // from outside inwards
                const x = dx ? (dx > 0 ? x1 - k : x0 + k) : t, z = dz ? (dz > 0 ? z1 - k : z0 + k) : t, b = at(x, y, z);
                if (!b || THIN.test(b) || !made(b)) { if (b && DOOR.test(b)) { /* a gate */ } else continue; }
                if (WINDOW.test(b)) glass.add(`${t},${y}`); else skin.push(b);
                break;
            }
        }
        sides[side] = { blocks: count(skin), windows: Math.round(glass.size / Math.max(1, glass.size + skin.length) * 100) };
    }
    // a way in: a door with the inside on one side and the open on the other, also behind a porch
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) for (let y = y0 - 1; y <= y0 + 5; y++) {
        const b = at(x, y, z);
        if (!b || !DOOR.test(b) || DOOR.test(at(x, y - 1, z) || '')) continue;
        const out = (dx, dz) => { for (let k = 1; k < 40; k++) { const a = x + dx * k, c = z + dz * k; if (a < x0 || a > x1 || c < z0 || c > z1) return k; if (solid(at(a, y, c)) && solid(at(a, y + 1, c))) return 99; } return 99; };
        const [side, far] = Object.entries(SIDES).map(([n, [dx, dz]]) => [n, out(dx, dz)]).sort((a, b) => a[1] - b[1])[0];
        if (far < 12) doors.push({ side, block: b, at: [x, y, z] });
    }
    const roof = count([...foot].map(i => at(x0 + Math.floor(i / D), high[i], z0 + i % D))), hs = tall.sort((a, b) => a - b), mid = hs[hs.length >> 1], flat = hs.filter(h => Math.abs(h - mid) <= 1).length / hs.length;
    const xs = [...foot].map(i => Math.floor(i / D)), zs = [...foot].map(i => i % D), seen = new Set();
    return {
        size: [Math.max(...xs) - Math.min(...xs) + 1, H, Math.max(...zs) - Math.min(...zs) + 1], from: [x0 + Math.min(...xs), y0, z0 + Math.min(...zs)], storeys, sides, roof: { blocks: roof, shape: flat > 0.75 ? 'flat' : hs.at(-1) - hs[0] > H * 0.45 ? 'stepped, parts of very different height' : 'sloped or domed' },
        doors: doors.filter(d => !seen.has(d.at.join()) && seen.add(d.at.join())),
    };
}

// the same as text for a model
export function describe(s, { name = 'This building', plans = true } = {}) {
    const lines = [`${name}: ${s.size[0]} wide (x), ${s.size[2]} deep (z), ${s.size[1]} high, north west corner at ${s.from.join(' ')}, ${s.storeys.length} storeys.`];
    for (const [side, v] of Object.entries(s.sides)) lines.push(`${side} side: ${words(v.blocks, 4)}; ${v.windows}% window${s.doors.filter(d => d.side === side).map(d => `; ${d.block} at ${d.at.join(' ')}`).join('')}`);
    lines.push(`Roof: ${s.roof.shape}, ${words(s.roof.blocks, 3)}`);
    s.storeys.forEach((f, n) => {
        lines.push('', `Storey ${n + 1}, floor at y ${f.y}, ${f.high} high${f.up ? `, ${f.up} goes on` : ''}:`);
        f.rooms.slice(0, 8).forEach((r, i) => lines.push(`  room ${i + 1}, ${r.size} squares around ${r.at.join(' ')}: ${r.things.length ? words(r.things, 9) : 'EMPTY'}${r.lights ? '' : ', DARK'}`));
        if (plans) lines.push(...f.plan.map(r => `  ${r}`), `  (${['# wall', 'o window', 'D door', 'L ladder', '. floor', ...f.legend].join(', ')})`);
    });
    return lines.join('\n');
}
