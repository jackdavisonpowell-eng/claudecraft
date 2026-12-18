// Buildings as drawings. The model draws floor plans, one character per block; code reads them, adds the roof, and sends
// back every structural mistake until the design holds up. Nothing here touches the world (see build.js for that).

const DIRS = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };
const FACINGS = Object.keys(DIRS);
const SIDES = Object.values(DIRS);
// names the builder may use without picking a wood type: filled in with whatever wood the bot really has
export const GENERIC = ['planks', 'log', 'stairs', 'slab', 'fence', 'door', 'trapdoor', 'bed'];
export const OPEN = '_', SKIP = '.';
const MAX_SIDE = 23, MAX_PLANS = 8, WALL = 4; // walls under 4 blocks disappear behind the eaves

const key = (x, y, z) => `${x},${y},${z}`;
const isDoor = b => /door$/.test(b) && !/trapdoor$/.test(b);
const isWindow = b => /glass|pane|iron_bars/.test(b);
const isSmall = b => /_wall$|fence$|fence_gate$|trapdoor$|torch|lantern|carpet|bed$|door$|pot|flower|ladder|chest|barrel|furnace|smoker|table|bookshelf|composter|lectern|anvil|grindstone|stonecutter|cauldron|button|lever|sign|banner|rail|pressure_plate/.test(b);
export const isLight = b => /torch|lantern|campfire|glowstone/.test(b);

// "oak_stairs north top" -> { block, facing, half, axis }
function parseBlock(text) {
    // "sea lantern" and "smooth quartz stairs" are names written with spaces
    const [block, ...words] = text.trim().toLowerCase().replace(/minecraft:/g, '').replace(/^(?:sea|end|smooth|polished|chiseled|quartz|gold|iron|glass)(?: (?!north|south|east|west|top|bottom|x\b|z\b)[a-z_]+)+/, t => t.replace(/ /g, '_')).split(/[\s,;[\]=]+/).filter(Boolean);
    const out = { block: { water: 'cauldron', lava: 'magma_block', fire: 'campfire', soul_fire: 'soul_campfire' }[block] || (/_sign$/.test(block) ? 'air' : block) }; // loose water floods the house, loose fire burns it down
    for (const w of words) {
        if (FACINGS.includes(w)) out.facing = w;
        else if (w === 'top') out.half = 'top';
        else if (w === 'x' || w === 'z') out.axis = w;
    }
    return out;
}

// Returns { title, palette, floors: [[row]], roof }. Throws an Error the model can act on.
// Returns { title, columns: {char: [block, ...]}, plans: [[row]], floor, base, roof }. Throws an Error the model can act on.
// With `prev`, the text is a correction: the parts it contains replace those of the previous drawing.
export function parseDesign(text, prev = null) {
    const d = { title: '', columns: {}, plans: [], floor: null, base: null, roof: null };
    let mode = null, at = 0;
    for (const raw of text.replace(/```\w*/g, '').split('\n')) {
        const line = raw.trim();
        if (!line) continue;
        let m;
        if ((m = line.match(/^TITLE:\s*(.+)/i))) d.title = m[1];
        else if (/^COLUMNS/i.test(line)) mode = 'columns';
        else if ((m = line.match(/^PLANS?\s*(\d+)?(?:\s*(?:-|to)\s*(\d+))?/i))) {
            mode = 'plan';
            at = Math.max(1, Number(m[1]) || 1) - 1;
            const rows = [];
            for (let k = at; k < Math.min(MAX_PLANS, Math.max(at + 1, Number(m[2]) || 0)); k++) d.plans[k] = rows; // "PLAN 2-4" is three equal storeys
        }
        else if ((m = line.match(/^FLOOR:\s*(.+)/i))) d.floor = parseBlock(m[1]);
        else if ((m = line.match(/^BASE:\s*(.+)/i))) d.base = parseBlock(m[1]);
        else if ((m = line.match(/^ROOF:\s*(.+)/i))) { d.roof = parseRoof(m[1]); mode = null; }
        else if ((m = line.match(/^TOWER\s*ROOF:\s*(.+)/i))) { d.tower = parseRoof(m[1]); mode = null; }
        else if ((m = line.match(/^DETAILS:\s*(.+)/i))) { d.details = m[1].toLowerCase().split(/[,;]/).map(t => t.trim().replace(/\s+/g, '_')).filter(Boolean); mode = null; }
        else if (/^END/i.test(line)) break;
        else if (mode === 'columns' && (m = line.match(/^(\S)\s*[=:]\s*(.+)$/))) d.columns[m[1]] = m[2].replace(/[(#].*$/, '').split(',').map(t => t.trim()).filter(Boolean).map(parseBlock);
        else if (mode === 'plan' && !/\w{3,} \w{3,}/.test(line) && line.replace(/ /g, '').length <= MAX_SIDE * 2) d.plans[at]?.push(line.replace(/ /g, '')); // longer lines are notes, not rows
    }
    delete d.columns[OPEN];
    delete d.columns[SKIP];
    // a character of its own for "nothing here" is just an empty square
    const empty = Object.keys(d.columns).filter(ch => d.columns[ch].every(b => b.block === 'air'));
    d.plans = Array.from(d.plans, rows => rows?.map(row => [...row].map(ch => (empty.includes(ch) ? OPEN : ch)).join('')));
    empty.forEach(ch => delete d.columns[ch]);
    if (!d.plans[0]?.length && !prev) throw new Error('There is no PLAN section.');
    // a row that only lost or gained outside squares at its end is not worth another model call
    const width = prev && !d.plans[0] ? prev.plans[0][0].length : mostCommon((d.plans[0] || []).map(r => r.length));
    d.plans = Array.from(d.plans, rows => rows?.map(r => r.length < width && r.endsWith(SKIP) ? r.padEnd(width, SKIP) : r.length > width && /^\.+$/.test(r.slice(width)) ? r.slice(0, width) : r));
    if (!prev) return { ...d, plans: d.plans.map(closeRooms) };
    const plans = [...prev.plans];
    d.plans.forEach((rows, i) => { if (rows?.length) plans[i] = rows; });
    return { title: d.title || prev.title, columns: { ...prev.columns, ...d.columns }, plans: plans.map(closeRooms), floor: d.floor || prev.floor, base: d.base || prev.base, roof: d.roof || prev.roof, tower: d.tower || prev.tower, details: d.details || prev.details };
}

// "outside" squares with walls all around them are a room the model marked with the wrong character
function closeRooms(rows) {
    if (!rows?.length) return rows;
    const g = rows.map(r => [...r]), queue = [], out = new Set();
    const visit = (x, z) => { if (g[z]?.[x] === SKIP && !out.has(`${x},${z}`)) { out.add(`${x},${z}`); queue.push([x, z]); } };
    g.forEach((r, z) => r.forEach((_, x) => { if (!z || !x || z === g.length - 1 || x === r.length - 1) visit(x, z); }));
    while (queue.length) { const [x, z] = queue.pop(); for (const [dx, dz] of SIDES) visit(x + dx, z + dz); }
    return g.map((r, z) => r.map((ch, x) => (ch === SKIP && !out.has(`${x},${z}`) ? OPEN : ch)).join(''));
}

function mostCommon(list) {
    const n = new Map();
    for (const v of list) n.set(v, (n.get(v) || 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] || 0;
}

function parseRoof(text) {
    const t = text.toLowerCase();
    const style = ['gable', 'hip', 'flat', 'battlement', 'spire', 'dome', 'none'].find(s => t.includes(s));
    if (!style) throw new Error(`ROOF must start with gable, hip, flat, battlement, spire, dome or none, got "${text}".`);
    const get = (name, d) => (t.match(new RegExp(`${name}\\s*=\\s*([a-z_0-9]+)`)) || [null, d])[1];
    return { style, ridge: get('ridge', 'x') === 'z' ? 'z' : 'x', stairs: get('stairs', 'stairs'), fill: get('fill', 'planks'), trim: get('trim', null), overhang: Math.min(1, Number(get('overhang', 1)) || 0) };
}

const storeyHeight = (d, i) => Math.max(WALL, ...[...new Set(d.plans[i].join(''))].map(ch => d.columns[ch]?.length || 0));

// Every block of the finished building, roof included: Map "x,y,z" -> { x, y, z, block, facing?, half?, axis? }
export function expand(d) {
    const cells = new Map(), open = new Set(), floors = [];
    const depth = d.plans[0].length, width = d.plans[0][0].length;
    const floor = d.floor || { block: 'planks' }, base = d.base || floor;
    const filled = (i, x, z) => i < d.plans.length && d.plans[i][z]?.[x] !== undefined && d.plans[i][z][x] !== SKIP;
    const ladder = (i, x, z) => d.columns[d.plans[i]?.[z]?.[x]]?.[0]?.block === 'ladder';
    let y0 = 0;
    d.plans.forEach((rows, i) => {
        const h = storeyHeight(d, i), area = new Set();
        floors.push(y0);
        rows.forEach((row, z) => [...row].forEach((ch, x) => {
            if (ch === SKIP) return;
            const edge = SIDES.some(([dx, dz]) => !filled(i, x + dx, z + dz));
            let stack = d.columns[ch] || [];
            // a ladder runs the whole storey and through the floor above, or nobody gets upstairs
            if (ladder(i, x, z) && (ladder(i + 1, x, z) || ladder(i - 1, x, z))) {
                if (ladder(i + 1, x, z)) stack = Array(h).fill(stack[0]);
                if (i > 0) cells.set(key(x, y0, z), { x, y: y0, z, ...stack[0] });
            }
            // walls and posts drawn shorter than the storey grow to meet the roof
            if (stack.length >= 3 && stack.length < h && stack.at(-1).block !== 'air') stack = [...stack, ...Array(h - stack.length).fill(stack.at(-1))];
            if (!cells.has(key(x, y0, z))) cells.set(key(x, y0, z), { x, y: y0, z, ...(i === 0 && edge ? base : floor) });
            for (let k = 0; k < h; k++) {
                const c = stack[k];
                if (c && c.block !== 'air') cells.set(key(x, y0 + 1 + k, z), { x, y: y0 + 1 + k, z, ...c });
                else open.add(key(x, y0 + 1 + k, z));
            }
            if (!filled(i + 1, x, z)) area.add(`${x},${z}`);
        }));
        y0 += h + 1;
        if (d.roof && d.roof.style !== 'none' && area.size) for (const part of d.tower ? islands(area) : [area]) {
            // the tower roof goes on whatever stands clear above the rest of the building
            const tower = d.tower && i > 0 && Math.sqrt(part.size) <= 9 && (i === d.plans.length - 1 || part.size <= 50) && isTower(d, i, part);
            addRoof(tower ? d.tower : d.roof, cells, part, y0, (x, z) => filled(i + 1, x, z));
        }
        // a flat ceiling over rooms that the next storey does not cover: their roof leans on that storey and stays open there
        if (d.details?.includes('ceiling') && i < d.plans.length - 1) for (const p of area) { const [x, z] = xz(p); if (!cells.has(key(x, y0, z))) cells.set(key(x, y0, z), { x, y: y0, z, ...floor }); }
    });
    for (const k of open) if (cells.has(k)) open.delete(k);
    // a ladder needs a solid back all the way up, also next to a window or in the middle of a room
    const rungs = new Map();
    for (const c of cells.values()) if (c.block === 'ladder') { const k = `${c.x},${c.z}`; if (!rungs.has(k)) rungs.set(k, []); rungs.get(k).push(c); }
    const firm = c => !!c && !isSmall(c.block) && !isWindow(c.block) && !/stairs$|slab$|air$|cauldron|campfire|path$/.test(c.block);
    for (const column of rungs.values()) {
        if (column.length < 5 && floors.length > 1) { for (const c of column) { cells.delete(key(c.x, c.y, c.z)); open.add(key(c.x, c.y, c.z)); } continue; } // leads nowhere
        const behind = (c, f) => [c.x - DIRS[f][0], c.y, c.z - DIRS[f][1]];
        const score = f => column.reduce((s, c) => { const b = cells.get(key(...behind(c, f))), way = cells.get(key(c.x + DIRS[f][0], c.y, c.z + DIRS[f][1])); return s + (b && (isDoor(b.block) || b.block === 'ladder') ? -20 : firm(b) ? 3 : b ? 1 : 0) - (firm(way) ? 1 : 0) - (!firm(b) && SIDES.some(([dx, dz]) => isDoor(cells.get(key(c.x - DIRS[f][0] + dx, c.y, c.z - DIRS[f][1] + dz))?.block || '')) ? 9 : 0); }, 0);
        const f = FACINGS.slice().sort((a, b) => score(b) - score(a))[0], solid = column.map(c => cells.get(key(...behind(c, f)))).find(firm);
        for (const c of column) {
            const [x, y, z] = behind(c, f), b = cells.get(key(x, y, z));
            c.facing = f;
            if (firm(b)) continue;
            cells.set(key(x, y, z), { x, y, z, block: solid?.block || 'log', ...(solid?.axis ? { axis: solid.axis } : {}) });
            open.delete(key(x, y, z));
        }
    }
    // a stray block or two that nothing holds is dropped; more than that is a mistake the model has to fix
    const held = new Set(), queue = [...cells.values()].filter(c => c.y === 0);
    for (const c of queue) held.add(key(c.x, c.y, c.z));
    while (queue.length) { const c = queue.pop(); for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) { const n = key(c.x + dx, c.y + dy, c.z + dz); if (cells.has(n) && !held.has(n)) { held.add(n); queue.push(cells.get(n)); } } }
    const stray = [...cells.keys()].filter(n => !held.has(n));
    if (stray.length <= 24 && held.size) for (const n of stray) cells.delete(n);
    return { cells, open, width, depth, floors };
}

// separate pieces of an outline
function islands(area) {
    const left = new Set(area), out = [];
    while (left.size) {
        const start = left.values().next().value, part = new Set([start]), queue = [start];
        left.delete(start);
        while (queue.length) { const [x, z] = queue.pop().split(',').map(Number); for (const [dx, dz] of SIDES) { const n = `${x + dx},${z + dz}`; if (left.has(n)) { left.delete(n); part.add(n); queue.push(n); } } }
        out.push(part);
    }
    return out;
}
// a tower is clearly smaller than the storey it grew out of at the bottom
const isTower = (d, i, part) => part.size * 1.8 <= [...d.plans[0].join('')].filter(ch => ch !== SKIP).length;

const xz = p => p.split(',').map(Number);
const AROUND = [-1, 0, 1].flatMap(i => [-1, 0, 1].map(j => [i, j])).filter(([i, j]) => i || j);

// Which roofed squares are house, and which are porch: a porch is whatever you can walk to from outside without a door.
function splitPorch(cells, area, top) {
    const wall = p => { const [x, z] = xz(p), c = cells.get(key(x, top - 1, z)); return !!c && !isSmall(c.block); };
    const inside = new Set(area), queue = [];
    for (const p of area) { const [x, z] = xz(p); if (!wall(p) && SIDES.some(([dx, dz]) => !area.has(`${x + dx},${z + dz}`))) queue.push(p); }
    queue.forEach(p => inside.delete(p));
    while (queue.length) {
        const [x, z] = xz(queue.pop());
        for (const [dx, dz] of SIDES) { const n = `${x + dx},${z + dz}`; if (inside.has(n) && !wall(n)) { inside.delete(n); queue.push(n); } }
    }
    const rooms = [...inside].filter(p => !wall(p));
    if (rooms.length < 4) return { house: new Set(area), porch: new Set() };
    const near = new Set(rooms.flatMap(p => { const [x, z] = xz(p); return AROUND.map(([i, j]) => `${x + i},${z + j}`); }));
    const house = new Set([...inside].filter(p => !wall(p) || near.has(p)));
    // thick walls and corner posts that touch the wall belong to the house; posts standing on their own are porch
    for (const p of house) { const [x, z] = xz(p); if (wall(p)) for (const [dx, dz] of SIDES) { const n = `${x + dx},${z + dz}`; if (inside.has(n) && wall(n)) house.add(n); } }
    return { house, porch: new Set([...area].filter(p => !house.has(p))) };
}

// The rectangle that covers the most of `left`; squares it covers that are not house count against it.
function bestRect(left, house) {
    const pts = [...left].map(xz), xs = pts.map(p => p[0]), zs = pts.map(p => p[1]);
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    let best = null;
    for (let ax = x0; ax <= x1; ax++) for (let az = z0; az <= z1; az++) for (let bx = ax; bx <= x1; bx++) for (let bz = az; bz <= z1; bz++) {
        let score = 0;
        for (let x = ax; x <= bx; x++) for (let z = az; z <= bz; z++) score += left.has(`${x},${z}`) ? 1 : house.has(`${x},${z}`) ? 0 : -2;
        if (!best || score > best.score) best = { score, ax, az, bx, bz };
    }
    return best;
}

// The main house and every wing get a roof of their own. Each roof is a height per square and the highest one wins,
// so a wing runs into the main roof the way a real one does. Heights are in half blocks, so wide roofs can be shallow.
function addRoof({ style, ridge, stairs, fill, overhang, tip = 'lightning_rod' }, cells, area, top, taken) {
    const slab = stairs.replace(/stairs$/, 'slab'), o = overhang;
    const put = (x, y, z, c) => { if (!cells.has(key(x, y, z))) cells.set(key(x, y, z), { x, y, z, ...c, roof: true }); };
    if (style === 'flat' || style === 'battlement') {
        for (const p of area) {
            const [x, z] = xz(p), outs = FACINGS.filter(f => !area.has(`${x + DIRS[f][0]},${z + DIRS[f][1]}`) && !taken(x + DIRS[f][0], z + DIRS[f][1]));
            put(x, top, z, { block: fill });
            if (!outs.length) continue;
            put(x, top + 1, z, { block: fill }); // a rim, with teeth on a fortified one
            if (style === 'battlement' && ((x + z) % 2 === 0 || outs.length > 1)) put(x, top + 2, z, { block: fill });
            else if (style === 'flat' && outs.length > 1) put(x, top + 2, z, { block: slab });
        }
        return;
    }
    if (style === 'spire' || style === 'dome') {
        // steps and the pieces between them in one material, or it looks like a chessboard
        const whole = stairs.replace(/_stairs$/, ''), body = /^(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|pale_oak|bamboo|crimson|warped)$/.test(whole) ? `${whole}_planks` : /(brick|tile)$/.test(whole) ? `${whole}s` : whole === 'stairs' ? 'planks' : /quartz$/.test(whole) ? (whole === 'quartz' ? 'quartz_block' : whole) : whole === 'purpur' ? 'purpur_block' : whole;
        // rings that step in: a spire climbs two or three blocks per ring, a dome follows a circle
        let ring = new Set(area), y = top, n = 0;
        const radius = Math.sqrt(area.size) / 2;
        while (ring.size && n < 14) {
            const next = new Set([...ring].filter(p => { const [x, z] = xz(p); return SIDES.every(([dx, dz]) => ring.has(`${x + dx},${z + dz}`)); }));
            const rise = style === 'spire' ? 2 : Math.max(1, Math.round(Math.sqrt(Math.max(0, radius ** 2 - Math.max(0, radius - n - 1) ** 2)) - Math.sqrt(Math.max(0, radius ** 2 - Math.max(0, radius - n) ** 2))));
            for (const p of ring) {
                if (next.has(p)) continue;
                const [x, z] = xz(p), out = FACINGS.find(f => !ring.has(`${x + DIRS[f][0]},${z + DIRS[f][1]}`)), back = { north: 'south', south: 'north', east: 'west', west: 'east' }[out];
                for (let k = 0; k < rise - 1; k++) put(x, y + k, z, { block: body });
                put(x, y + rise - 1, z, next.size ? { block: stairs, facing: back } : { block: body });
            }
            // the inside of each step, so no gap shows between two rings
            for (const p of next) { const [x, z] = xz(p); if (SIDES.some(([dx, dz]) => !next.has(`${x + dx},${z + dz}`))) put(x, y + rise - 1, z, { block: body }); }
            y += rise;
            n++;
            if (!next.size) for (const p of ring) { const [x, z] = xz(p); if (ring.size <= 2) { put(x, y, z, { block: body.includes('planks') ? 'fence' : `${body.replace(/s$/, '').replace(/_block$/, '')}_wall`, maybe: true }); put(x, y + 1, z, { block: tip, maybe: true }); } }
            ring = next;
        }
        return;
    }
    const { house, porch } = splitPorch(cells, area, top);
    const roof = new Map(), left = new Set(house);
    const eave = o ? top - 1 : top; // with an overhang the eave is level with the top of the wall, not floating above it
    let main = null;
    for (let n = 0; n < 5 && left.size; n++) {
        const r = bestRect(left, house);
        const w = r.bx - r.ax + 1, l = r.bz - r.az + 1;
        for (const p of [...left]) { const [x, z] = xz(p), m = main ? 0 : 1; if (x >= r.ax - m && x <= r.bx + m && z >= r.az - m && z <= r.bz + m) left.delete(p); }
        // a narrow strip along a taller storey leans against it
        const high = Math.min(w, l) > 3 ? null : FACINGS.find(f => {
            const [dx, dz] = DIRS[f], side = dx ? Array.from({ length: l }, (_, i) => [dx > 0 ? r.bx + 1 : r.ax - 1, r.az + i]) : Array.from({ length: w }, (_, i) => [r.ax + i, dz > 0 ? r.bz + 1 : r.az - 1]);
            return side.length >= Math.min(w, l) && side.filter(([x, z]) => taken(x, z)).length * 2 > side.length;
        });
        let along = w === l ? ridge : w > l ? 'x' : 'z';
        const reach = { ...r };
        if (main && !high) {
            // the ridge of a wing points at the main house and carries on until it disappears under the main roof
            const inX = r.ax <= main.bx && r.bx >= main.ax, inZ = r.az <= main.bz && r.bz >= main.az;
            if (inX !== inZ) along = inX ? 'z' : 'x';
            if (inX && !inZ) { if (r.az > main.bz) reach.az = (main.az + main.bz) >> 1; else reach.bz = (main.az + main.bz + 1) >> 1; }
            if (inZ && !inX) { if (r.ax > main.bx) reach.ax = (main.ax + main.bx) >> 1; else reach.bx = (main.ax + main.bx + 1) >> 1; }
        }
        const faces = high ? [high] : style === 'hip' && !main ? FACINGS : along === 'x' ? ['south', 'north'] : ['east', 'west'];
        const across = high ? 1 : Math.min(...(faces.length === 4 ? [w, l] : along === 'x' ? [l] : [w]));
        const step = across > 9 ? 0.5 : 1;
        let peak = 0;
        for (let x = reach.ax - o; x <= reach.bx + o; x++) for (let z = reach.az - o; z <= reach.bz + o; z++) {
            if (taken(x, z)) continue;
            // how far this square is from each eave; a stair faces the way the roof climbs
            const dist = { south: z - (reach.az - o), north: reach.bz + o - z, east: x - (reach.ax - o), west: reach.bx + o - x };
            const facing = faces.reduce((a, f) => (dist[f] < dist[a] ? f : a)), k = dist[facing];
            const opposite = { north: 'south', south: 'north', east: 'west', west: 'east' }[facing];
            const cap = faces.includes(opposite) && dist[opposite] === k;
            const h = Math.min(eave + k * step, main ? main.peak : Infinity);
            peak = Math.max(peak, h);
            const p = `${x},${z}`, old = roof.get(p);
            if (!old || h > old.h) roof.set(p, { h, facing, flat: cap || step < 1 });
        }
        if (!main) main = { ...r, peak };
    }
    // porches: a low slab roof that carries on from the eave. It stays level: one more step down and it would hang on nothing
    let ring = new Set(house), under = false;
    const rest = new Set(porch);
    for (let k = 1; rest.size && k < 12; k++) {
        const now = [...rest].filter(p => { const [x, z] = xz(p); return SIDES.some(([dx, dz]) => ring.has(`${x + dx},${z + dz}`)); });
        if (!now.length) break;
        if (k === 1) under = now.filter(p => roof.get(p)?.h === eave).length * 2 > now.length;
        for (const p of now) {
            rest.delete(p);
            ring.add(p);
            if (roof.get(p)?.h === eave) continue;
            roof.set(p, { h: Math.max(top - 1, top - 0.5 * (k + (under ? 1 : 0))), flat: true, porch: true });
        }
    }
    // the gable walls use the wall's own material, not the roof's
    const count = {};
    for (const p of house) { const [x, z] = xz(p), c = cells.get(key(x, top - 1, z)); if (c && !isSmall(c.block) && !isWindow(c.block) && !/log$/.test(c.block)) count[c.block] = (count[c.block] || 0) + 1; }
    const gable = Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0] || fill;
    for (const [p, r] of roof) {
        const [x, z] = xz(p), y = Math.floor(r.h), under = cells.get(key(x, top - 1, z));
        if (area.has(p)) for (let t = y; t < top; t++) { const c = cells.get(key(x, t, z)); if (c && !c.roof) cells.delete(key(x, t, z)); } // posts stop at the roof
        if (house.has(p) && under && !isSmall(under.block)) for (let t = top; t < y; t++) put(x, t, z, { block: gable });
        put(x, y, z, r.flat ? { block: slab, ...(r.h > y ? { half: 'top' } : {}) } : { block: stairs, facing: r.facing });
        // a full block under each step, so the next stair has something to be placed against. Not on the overhang: it hangs on its neighbour
        const beside = SIDES.map(([dx, dz]) => roof.get(`${x + dx},${z + dz}`)).filter(Boolean);
        if (!r.porch && y > eave && beside.some(n => Math.floor(n.h) < y) && area.has(p)) put(x, y - 1, z, { block: fill });
    }
    // a window high in each gable that has room for one
    for (const f of FACINGS) {
        const face = [...cells.values()].filter(c => c.roof && c.block === gable && c.y >= top && !cells.has(key(c.x + DIRS[f][0], c.y, c.z + DIRS[f][1])) && !cells.has(key(c.x - DIRS[f][0], c.y, c.z - DIRS[f][1])));
        const rows = new Map();
        for (const c of face) { const k = `${DIRS[f][0] ? c.x : c.z},${c.y}`; rows.set(k, [...(rows.get(k) || []), c]); }
        const row = [...rows.values()].filter(r => r.length >= 3 && r.length % 2 && r[0].y === top + 1)[0];
        if (row) { row.sort((a, b) => a.x - b.x || a.z - b.z); row[row.length >> 1].block = 'glass_pane'; }
    }
}

// Everything wrong with a design, in words the model can act on. Empty list = buildable.
// With `brief`, also what was asked for and is not there.
const ASKED = [[/\bbeds?\b|\bbedroom/i, /bed$/, 'a bed'], [/book|library/i, /bookshelf/, 'bookshelves'], [/kitchen/i, /furnace|smoker/, 'a furnace or smoker for the kitchen'],
    [/blacksmith|smithy|forge/i, /furnace|anvil|smithing_table/, 'a furnace, anvil or smithing table'], [/storage|storehouse|warehouse/i, /chest|barrel/, 'chests or barrels']];
export function checkDesign(d, isBlock, brief = '') {
    const bad = [];
    const width = d.plans[0][0]?.length || 0, depth = d.plans[0].length;
    d.plans.forEach((rows, i) => {
        if (!rows) { bad.push(`PLAN ${i + 1} is missing.`); return; }
        if (rows.length !== depth) bad.push(`PLAN ${i + 1} has ${rows.length} rows, but PLAN 1 has ${depth}. Upper plans use the same grid.`);
        rows.forEach((row, z) => { if (row.length !== width) bad.push(`PLAN ${i + 1} row ${z + 1} has ${row.length} squares, must be ${width}: "${[...row].join(' ')}"`); });
    });
    if (d.plans.length > MAX_PLANS) bad.push(`At most ${MAX_PLANS} PLANs.`);
    const used = new Set(d.plans.flat().join(''));
    const known = b => GENERIC.includes(b) || isBlock(b);
    for (const ch of used) if (ch !== OPEN && ch !== SKIP && !d.columns[ch]) bad.push(`"${ch}" is drawn but not listed under COLUMNS.`);
    for (const [ch, stack] of Object.entries(d.columns)) {
        if (!used.has(ch)) continue;
        for (const c of stack) if (c.block !== 'air' && !known(c.block)) bad.push(`COLUMNS ${ch}: "${c.block}" is not a Minecraft block.`);
        if (stack.length > 6) bad.push(`COLUMNS ${ch} is ${stack.length} blocks tall; at most 6.`);
    }
    for (const b of [d.floor?.block, d.base?.block, ...[d.roof, d.tower].flatMap(q => (q && q.style !== 'none' ? [q.stairs, q.fill, q.trim] : []))]) if (b && !known(b)) bad.push(`"${b}" is not a Minecraft block.`);
    if (!d.roof) bad.push('There is no ROOF line.');
    else if (/gable|hip/.test(d.roof.style) && !/stairs$/.test(d.roof.stairs)) bad.push('ROOF: stairs= must be a stairs block.');
    if (width < 5 || depth < 5 || width > MAX_SIDE || depth > MAX_SIDE) bad.push(`Size is ${width}x${depth}; each side must be 5 to ${MAX_SIDE}.`);
    if (bad.length) return bad.slice(0, 8); // shape first: the checks below need a clean grid

    const { cells, open } = expand(d);
    const at = (x, y, z) => cells.get(key(x, y, z));
    const all = [...cells.values()];
    const full = c => !!c && !isSmall(c.block);

    // floating pieces: everything must connect to the ground
    const seen = new Set(), queue = all.filter(c => c.y === 0);
    if (!queue.length) bad.push('The plan is empty.');
    queue.forEach(c => seen.add(key(c.x, c.y, c.z)));
    while (queue.length) {
        const c = queue.pop();
        for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
            const k = key(c.x + dx, c.y + dy, c.z + dz);
            if (cells.has(k) && !seen.has(k)) { seen.add(k); queue.push(cells.get(k)); }
        }
    }
    const loose = all.filter(c => !seen.has(key(c.x, c.y, c.z)));
    if (loose.length) bad.push(`${loose.length} blocks float with nothing holding them, e.g. ${loose[0].block} at row ${loose[0].z + 1}, square ${loose[0].x + 1}, ${loose[0].y} blocks up.`);

    // door: two high, standing on something, with a way in and a way out
    const doors = all.filter(c => isDoor(c.block) && !(at(c.x, c.y - 1, c.z) && isDoor(at(c.x, c.y - 1, c.z).block)));
    const good = doors.filter(c => at(c.x, c.y + 1, c.z) && isDoor(at(c.x, c.y + 1, c.z).block) && full(at(c.x, c.y - 1, c.z)));
    if (!doors.length) bad.push('There is no door. Add a column that starts with door, door.');
    else if (!good.length) bad.push('A door column must start with door, door (bottom and top half).');
    else if (!good.some(c => [['north', 'south'], ['west', 'east']].some(pair => pair.every(f => !full(at(c.x + DIRS[f][0], c.y, c.z + DIRS[f][1])))))) bad.push('The door is blocked: the squares right in front of it and right behind it must be open.');

    // rooms: air the outside can not reach. Porch squares are open air too, so start from outside instead of guessing a room
    const maxY = Math.max(...all.map(c => c.y)) + 1;
    const STEPS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    const passes = (x, y, z) => { const c = at(x, y, z); return !c || (isSmall(c.block) && !isDoor(c.block)); };
    const from = new Map([[key(-1, 1, -1), null]]), air = [[-1, 1, -1]];
    for (let n = 0; n < air.length; n++) {
        const [x, y, z] = air[n];
        for (const [dx, dy, dz] of STEPS) {
            const p = [x + dx, y + dy, z + dz], k = key(...p);
            if (from.has(k) || p[0] < -1 || p[2] < -1 || p[0] > width || p[2] > depth || p[1] < 0 || p[1] > maxY || !passes(...p)) continue;
            from.set(k, air[n]);
            air.push(p);
        }
    }
    const ground = [];
    d.plans[0].forEach((row, z) => [...row].forEach((ch, x) => { if (ch === OPEN) ground.push([x, 1, z]); }));
    const room = ground.filter(p => !from.has(key(...p)));
    if (room.length < 6) {
        // follow the air from the middle of the plan back out, and name the square where it gets through
        const mid = ground.sort((a, b) => Math.hypot(a[0] - width / 2, a[2] - depth / 2) - Math.hypot(b[0] - width / 2, b[2] - depth / 2)).find(p => from.has(key(...p)));
        let hole = null;
        for (let p = room.length ? null : mid; p; p = from.get(key(...p))) {
            const ch = d.plans[0][p[2]]?.[p[0]] ?? SKIP;
            if (ch === SKIP) break;
            hole = { x: p[0], y: p[1], z: p[2], ch };
        }
        if (!hole) bad.push(`The closed-in room has only ${room.length} "${OPEN}" squares. It needs at least 6, inside the outer walls.`);
        else bad.push(`The room is open to the outside at row ${hole.z + 1}, square ${hole.x + 1}, ` + (hole.ch === OPEN ? `which is "${OPEN}" where the outer wall should be. Put a wall column there.`
            : `where column ${hole.ch} has an opening ${hole.y} block${hole.y > 1 ? 's' : ''} up. Use a full wall, window or door column in the outer wall.`) + ' A porch goes outside the wall and the door.');
    }

    // the order itself
    for (const [word, block, what] of ASKED) if (word.test(brief) && !all.some(c => block.test(c.block))) bad.push(`The order asks for ${what}, but none is drawn on a plan. List the column and put its character on the plan.`);
    if (/porch|veranda/i.test(brief) && ground.filter(p => from.has(key(...p))).length < 3) bad.push(`The order asks for a porch. Draw at least 3 "${OPEN}" squares in a row outside the wall, in front of the door, with a post column at each end.`);
    if (/two.?stor|second (floor|stor)|upstairs/i.test(brief) && d.plans.length < 2) bad.push('The order asks for two storeys. Add PLAN 2 on the same grid, and a ladder column in the same spot on both.');
    if (d.plans.length > 1 && !d.plans[0].some((row, z) => [...row].some((ch, x) => d.columns[ch]?.[0]?.block === 'ladder' && d.columns[d.plans[1]?.[z]?.[x]]?.[0]?.block === 'ladder'))) bad.push('Nobody can get upstairs. Put a ladder column on the same square of PLAN 1 and PLAN 2, next to a wall.');

    // looks
    const wall = all.filter(c => !c.roof && c.y > 0 && full(c) && !isWindow(c.block));
    const kinds = new Set(wall.map(c => c.block.replace(/^(oak|birch|spruce|dark_oak|jungle|acacia|cherry|mangrove)_/, '')));
    if (kinds.size < 2) bad.push('The walls are all one material. Use a second material for the frame, corners or base.');
    // a window counts for the side of the building you see it from
    const sides = FACINGS.filter(f => all.filter(c => isWindow(c.block) && c.y > 0 && c.y < 4 && !cells.has(key(c.x + DIRS[f][0], c.y, c.z + DIRS[f][1])) && !open.has(key(c.x + DIRS[f][0], c.y, c.z + DIRS[f][1])) || isWindow(c.block) && c.y < 4 && porch(d, c, f)).length > 0);
    if (sides.length < 3) bad.push(`Only ${sides.length} side${sides.length === 1 ? ' has' : 's have'} windows on the ground storey (${sides.join(', ') || 'none'}). Put window columns in the outer walls of at least three sides, the door side included.`);
    const wallTop = Math.max(...wall.map(c => c.y)), roofTop = Math.max(0, ...all.filter(c => c.roof).map(c => c.y));
    if (!/spire|dome/.test(d.roof.style + (d.tower?.style || '')) && roofTop - wallTop > wallTop + 1) bad.push(`The roof is ${roofTop - wallTop} blocks tall on walls of ${wallTop}; it looks squashed. Make the walls 4 blocks high, or the building narrower across the ridge.`);
    const dear = [...new Set(all.map(c => c.block))].filter(b => /(iron|gold|diamond|emerald|netherite|lapis|redstone|copper)_block$|obsidian|beacon/.test(b));
    if (dear.length) bad.push(`${dear.join(', ')} costs far too much. Use stone, wood, bricks or glass.`);
    const outline = new Set(wall.filter(c => c.y === 1).map(c => `${c.x},${c.z}`));
    const xs = [...outline].map(p => +p.split(',')[0]), zs = [...outline].map(p => +p.split(',')[1]);
    const box = (Math.max(...xs) - Math.min(...xs) + 1) * 2 + (Math.max(...zs) - Math.min(...zs) + 1) * 2 - 4;
    const onBox = [...outline].filter(p => { const [x, z] = p.split(',').map(Number); return x === Math.min(...xs) || x === Math.max(...xs) || z === Math.min(...zs) || z === Math.max(...zs); }).length;
    if (onBox >= box - 2) bad.push('The outline is a plain box. Give it depth: a porch, a wing, an inset entrance, or corner posts that stick out one block from the wall.');
    return bad.slice(0, 6);
}

// a window looking onto its own porch still faces that side
function porch(d, c, f) {
    let x = c.x + DIRS[f][0], z = c.z + DIRS[f][1];
    for (let n = 0; n < 5; n++, x += DIRS[f][0], z += DIRS[f][1]) {
        const ch = d.plans[0][z]?.[x] ?? SKIP;
        if (ch === SKIP) return n > 0;
        if (ch !== OPEN && !(d.columns[ch] || []).every(b => isSmall(b.block) || b.block === 'air' || /log$/.test(b.block))) return false;
    }
    return false;
}

// Fill one-wide gaps in the outer wall with the building's own wall. A forgotten square cost a whole redraw, about 30 seconds each.
export function sealRoom(d) {
    const solid = ch => { const c = d.columns[ch]; return !!c && c.length >= 3 && c.slice(0, 3).every(b => b.block !== 'air' && (!isSmall(b.block) || isDoor(b.block))); };
    const plain = Object.keys(d.columns).filter(ch => solid(ch) && !d.columns[ch].some(b => isWindow(b.block) || isDoor(b.block) || /log$/.test(b.block)));
    const plan = d.plans[0].map(r => [...r]), depth = plan.length, width = plan[0].length, at = (x, z) => plan[z]?.[x] ?? SKIP;
    const uses = ch => plan.flat().filter(c => c === ch).length;
    const wall = plain.sort((a, b) => uses(b) - uses(a))[0];
    if (!wall) return d;
    for (let fixes = 0; fixes <= 8; fixes++) {
        const from = new Map([['-1,-1', null]]), queue = [[-1, -1]];
        for (let n = 0; n < queue.length; n++) for (const [dx, dz] of SIDES) {
            const x = queue[n][0] + dx, z = queue[n][1] + dz, k = `${x},${z}`;
            if (x < -1 || z < -1 || x > width || z > depth || from.has(k) || solid(at(x, z))) continue;
            from.set(k, queue[n]);
            queue.push([x, z]);
        }
        const squares = [];
        plan.forEach((r, z) => r.forEach((ch, x) => { if (ch === OPEN) squares.push([x, z]); }));
        if (squares.filter(([x, z]) => !from.has(`${x},${z}`)).length >= 6) return fixes ? { ...d, plans: [plan.map(r => r.join('')), ...d.plans.slice(1)] } : d;
        // walk from the middle of the plan to the outside; the gap is the square with wall on both sides of it
        let p = squares.sort((a, b) => Math.hypot(a[0] - width / 2, a[1] - depth / 2) - Math.hypot(b[0] - width / 2, b[1] - depth / 2))[0], gap = null;
        for (; p && !gap; p = from.get(`${p[0]},${p[1]}`)) {
            const [x, z] = p;
            if (at(x, z) !== SKIP && (solid(at(x - 1, z)) && solid(at(x + 1, z)) || solid(at(x, z - 1)) && solid(at(x, z + 1)))) gap = p;
        }
        if (!gap) return d;
        plan[gap[1]][gap[0]] = wall;
    }
    return d;
}

// Walk the building like a player: start outside, go through doors, up steps and ladders. Returns the floor squares nobody can reach.
export function unreachable(d, doors = true) {
    const { cells, width, depth, floors } = expand(d);
    const at = (x, y, z) => cells.get(key(x, y, z)), top = Math.max(...floors) + 3;
    const free = c => !c || /torch|carpet|ladder|button|lever|sign|rail|pressure_plate|fence_gate/.test(c.block) || doors && isDoor(c.block) && !/iron/.test(c.block);
    const ladder = (x, y, z) => at(x, y, z)?.block === 'ladder';
    const outdoors = (x, z) => x < 0 || z < 0 || x >= width || z >= depth || d.plans.every(rows => rows[z][x] === SKIP);
    const stand = (x, y, z) => free(at(x, y, z)) && free(at(x, y + 1, z)) && (ladder(x, y, z) || (y === 1 && outdoors(x, z)) || (!!at(x, y - 1, z) && (!isSmall(at(x, y - 1, z).block) || ladder(x, y - 1, z)))); // nobody should have to climb over a chest
    const seen = new Set([key(-1, 1, -1)]), queue = [[-1, 1, -1]];
    const go = (x, y, z) => { const k = key(x, y, z); if (x >= -1 && z >= -1 && x <= width && z <= depth && y >= 1 && y <= top && !seen.has(k) && stand(x, y, z)) { seen.add(k); queue.push([x, y, z]); } };
    while (queue.length) {
        const [x, y, z] = queue.pop();
        for (const [dx, dz] of SIDES) {
            go(x + dx, y, z + dz);
            go(x + dx, y - 1, z + dz);
            if (free(at(x, y + 2, z))) go(x + dx, y + 1, z + dz);
        }
        if (ladder(x, y, z)) { go(x, y + 1, z); go(x, y - 1, z); }
    }
    const lost = [];
    d.plans.forEach((rows, i) => rows.forEach((row, z) => [...row].forEach((ch, x) => { if (ch === OPEN && stand(x, floors[i] + 1, z) && !seen.has(key(x, floors[i] + 1, z))) lost.push({ i, x, z }); })));
    return { lost, reached: (i, x, z) => seen.has(key(x, floors[i] + 1, z)) };
}

// The model counts the dots before an upper storey wrong, the same way on every row: the whole floor then hangs a block over the side.
// Only when a slide of one or two blocks puts all of it back on the storey below. An overhang on purpose sticks out on both sides and stays
export function slideBack(below, plan, isLadder = () => false) {
    const at = (p, x, z) => p[z]?.[x] ?? SKIP, width = plan[0].length, spots = plan.flatMap((r, z) => [...r].map((ch, x) => [x, z, ch])).filter(([, , ch]) => ch !== SKIP);
    const hangs = (dx, dz) => spots.filter(([x, z]) => at(below, x + dx, z + dz) === SKIP).length;
    if (!spots.length || !hangs(0, 0)) return plan;
    const ways = [];
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) if ((dx || dz) && !hangs(dx, dz)) ways.push([dx, dz]);
    const [dx, dz] = ways.sort((a, b) => Math.hypot(...a) - Math.hypot(...b))[0] || [];
    if (dx === undefined) return plan;
    const out = plan.map(() => Array(width).fill(SKIP));
    for (const [x, z, ch] of spots) out[z + dz][x + dx] = ch;
    // the ladder was in the right place: it stays over the one below
    for (const [x, z, ch] of spots) if (isLadder(ch) && isLadder(at(below, x, z)) && out[z][x] === OPEN) { out[z][x] = ch; out[z + dz][x + dx] = OPEN; }
    return out.map(r => r.join(''));
}

// Put right what does not need a new drawing: block names that are nearly right, a forgotten ladder, a side without windows.
const NEARLY = { brick_block: 'bricks', hay_bale: 'hay_block', hay: 'hay_block', stone_brick: 'stone_bricks', water: 'blue_stained_glass', lava: 'magma_block', bench: 'stairs', table: 'crafting_table', stool: 'stairs', shelf: 'bookshelf', painting: 'bookshelf', rug: 'red_carpet', carpet: 'red_carpet', wool: 'white_wool', copper_stairs: 'cut_copper_stairs', stained_glass: 'glass', plank: 'planks', iron_door: 'door', sign: 'bookshelf', item_frame: 'bookshelf', candle: 'lantern', forge: 'blast_furnace', stove: 'furnace', oven: 'furnace', bell: 'bell', fireplace: 'campfire', crate: 'barrel', straw: 'hay_block', thatch: 'hay_block' };
export function fixName(name, isBlock) {
    const known = b => GENERIC.includes(b) || b === 'air' || isBlock(b);
    if (known(name)) return name;
    const quartz = /quartz/.test(name) && (/stairs$/.test(name) ? 'smooth_quartz_stairs' : /slab$/.test(name) ? 'smooth_quartz_slab' : 'smooth_quartz'); // polished_quartz, dark_quartz, quartz_floor
    const tries = [NEARLY[name], name.replace(/_log_stairs$|_planks_stairs$|_wood_stairs$/, '_stairs').replace(/_log_slab$|_planks_slab$|_wood_slab$/, '_slab').replace(/^stripped_(.*(stairs|slab))$/, '$1'), name.replace(/bricks_(stairs|slab|wall)$/, 'brick_$1'), name.replace(/tiles_(stairs|slab|wall)$/, 'tile_$1'), name.replace(/copper_(stairs|slab)$/, 'cut_copper_$1'), `${name}s`, name.replace(/s$/, ''), `${name}_block`, name.replace(/_block$/, ''), `${name}_planks`, name.replace(/^smooth_|^polished_|^chiseled_|^cracked_/, ''),
        /(terracotta|concrete|wool|calcite|basalt|block|tuff)_stairs$/.test(name) ? { white: 'smooth_quartz_stairs', red: 'brick_stairs', orange: 'acacia_stairs', brown: 'dark_oak_stairs', black: 'polished_blackstone_stairs', gray: 'deepslate_tile_stairs', green: 'dark_prismarine_stairs', blue: 'prismarine_brick_stairs', cyan: 'dark_prismarine_stairs', yellow: 'smooth_sandstone_stairs' }[name.split('_')[0]] || 'stone_brick_stairs' : null, /_stairs$/.test(name) ? 'stairs' : /_slab$/.test(name) ? 'slab' : /pane$/.test(name) ? 'glass_pane' : /glass/.test(name) ? 'glass' : /carpet/.test(name) ? 'red_carpet' : /shelf/.test(name) ? 'bookshelf' : /barrel|cask/.test(name) ? 'barrel' : /_bars$/.test(name) ? 'iron_bars' : /^coal|charcoal/.test(name) ? 'coal_block' : /_door$/.test(name) ? 'door' : /_log$/.test(name) ? 'log' : /_planks$/.test(name) ? 'planks' : null];
    return [...tries, quartz].find(t => t && known(t)) || (/_bed$/.test(name) ? 'bed' : name);
}
export function mend(d, isBlock, { storeys = 1, brief = '' } = {}) {
    d = { ...d, columns: Object.fromEntries(Object.entries(d.columns).map(([ch, st]) => [ch, st.slice(0, 6).map(c => ({ ...c, block: fixName(c.block, isBlock) }))])), plans: d.plans.map(rows => [...rows]) };
    for (const k of ['floor', 'base']) if (d[k]) d[k] = { ...d[k], block: fixName(d[k].block, isBlock) };
    for (const k of ['roof', 'tower']) if (d[k] && d[k].style !== 'none') { const full = fixName(d[k].fill, isBlock); d[k] = { ...d[k], stairs: fixName(d[k].stairs, isBlock), fill: /stairs$|slab$/.test(full) ? fixName(full.replace(/_(stairs|slab)$/, ''), isBlock) : full, ...(d[k].trim ? { trim: fixName(d[k].trim, isBlock) } : {}) }; }
    // iron doors need redstone and the path finder does not know copper ones
    for (const st of Object.values(d.columns)) for (const b of st) if (isDoor(b.block) && /iron|copper/.test(b.block)) b.block = 'door';
    // furniture nobody has heard of becomes a barrel; rows a square or three off are stretched or squeezed where nothing happens
    for (const st of Object.values(d.columns)) if (st.filter(b => b.block !== 'air').length < 3) for (const b of st) if (b.block !== 'air' && !GENERIC.includes(b.block) && !isBlock(b.block)) b.block = /fence|rail|rope|pole|post/.test(b.block) ? 'fence' : 'barrel';
    const lengths = {};
    for (const row of d.plans.flat()) lengths[row.length] = (lengths[row.length] || 0) + 1;
    const usual = +(Object.entries(lengths).sort((a, b) => b[1] - a[1])[0]?.[0] || 0);
    d.plans = d.plans.map(rows => rows.map(row => {
        for (let n = 0; n < 4 && row.length !== usual; n++) { let k = [...row].findIndex((ch, x) => x && ch === row[x - 1] && ch !== SKIP); if (k < 0) k = row.indexOf(OPEN); if (k < 0) k = row.lastIndexOf(SKIP); if (k < 0) break; row = row.length > usual ? row.slice(0, k) + row.slice(k + 1) : row.slice(0, k) + row[k] + row.slice(k); }
        return row;
    }));
    const tall = d.plans[0].length;
    d.plans = d.plans.map(rows => (rows.length > tall ? rows.slice(0, tall) : [...rows, ...Array(tall - rows.length).fill(SKIP.repeat(usual))]));
    const porch = /porch|veranda/i.test(brief);
    if (porch && usual && usual <= MAX_SIDE - 4 && tall <= MAX_SIDE - 4) d.plans = d.plans.map(rows => { const blank = SKIP.repeat(usual + 4); return [blank, blank, ...rows.map(r => `${SKIP}${SKIP}${r}${SKIP}${SKIP}`), blank, blank]; }); // room for a porch on any side
    const depth = d.plans[0].length, width = d.plans[0][0]?.length;
    if (!width || d.plans.some(rows => !rows || rows.length !== depth || rows.some(r => r.length !== width))) return d;
    for (let i = 1; i < d.plans.length; i++) d.plans[i] = slideBack(d.plans[i - 1], d.plans[i], ch => d.columns[ch]?.[0]?.block === 'ladder');
    const spare = () => { const used = new Set(d.plans.flat().join('')); for (const c of Object.keys(d.columns)) if (!used.has(c) && /[0-9$%^&*~+?a-z]/.test(c) && !fresh.has(c)) delete d.columns[c]; const c = [...'0123456789$%^&*~+?abcdefghijklmnopqrstuvwxyz'].find(q => !d.columns[q]); if (c) fresh.add(c); return c; }, fresh = new Set();
    const at = (i, x, z) => d.plans[i]?.[z]?.[x] ?? SKIP, set = (i, x, z, ch) => { const row = d.plans[i][z]; d.plans[i][z] = row.slice(0, x) + ch + row.slice(x + 1); };
    const first = ch => d.columns[ch]?.[0]?.block || '', wall = ch => (d.columns[ch]?.length || 0) >= 3 && d.columns[ch].slice(0, 3).every(b => b.block !== 'air' && !isDoor(b.block) && (!isSmall(b.block) || isWindow(b.block)));
    // a letter that was never listed: the same one in the other case, or else a piece of the commonest wall at the edge and floor inside
    const strange = [...new Set(d.plans.flat().join(''))].filter(ch => ch !== OPEN && ch !== SKIP && !d.columns[ch]), count = {};
    for (const ch of d.plans[0].join('')) if (wall(ch)) count[ch] = (count[ch] || 0) + 1;
    const common = Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0];
    if (strange.length > 4 || strange.length && !common) return d;
    for (const ch of strange) { const twin = [ch.toUpperCase(), ch.toLowerCase()].find(c => d.columns[c]); d.plans = d.plans.map((rows, i) => rows.map((row, z) => [...row].map((c, x) => (c !== ch ? c : twin || (SIDES.some(([dx, dz]) => at(i, x + dx, z + dz) === SKIP) ? common : OPEN))).join(''))); }
    const cells = [];
    for (let z = 0; z < depth; z++) for (let x = 0; x < width; x++) cells.push([x, z]);
    for (const [ch, st] of Object.entries(d.columns)) {
        // furniture listed from the ceiling down, and doors standing on a sill
        const lead = st.findIndex(b => b.block !== 'air');
        if (lead > 0 && lead === st.length - 1 && !isLight(st[lead].block)) d.columns[ch] = isWindow(st[lead].block) ? [{ block: d.base?.block || 'planks' }, st[lead], st[lead], { block: d.base?.block || 'planks' }] : [st[lead]];
        const door = st.findIndex(b => isDoor(b.block));
        if (door > 0 && isDoor(st[door + 1]?.block || '')) d.columns[ch] = [...st.slice(door), ...st.slice(0, door).reverse().map(() => st[0])].slice(0, 4);
        else if (door === 0 && !isDoor(st[1]?.block || '')) d.columns[ch] = [st[0], st[0], ...st.slice(1)].slice(0, 5);
        while (d.columns[ch].length > 1 && d.columns[ch].at(-1).block === 'air') d.columns[ch].pop();
        // a wall goes all the way up
        const c = d.columns[ch]; if (c.length >= 3 && c.slice(0, 2).every(b => b.block !== 'air' && (!isSmall(b.block) || isWindow(b.block) || isDoor(b.block)))) c.forEach((b, k) => { if (k > 1 && (b.block === 'air' || isSmall(b.block) && !isWindow(b.block))) c[k] = { block: c.find(q => !isSmall(q.block) && q.block !== 'air')?.block || 'planks' }; });
    }
    // a wall listed as a single block: it stands along the outside, so it was meant to be a whole wall
    const rim = ([x, z], i) => SIDES.some(([dx, dz]) => at(i, x + dx, z + dz) === SKIP);
    for (const [ch, st] of Object.entries(d.columns)) {
        if (st.length > 2 || isDoor(st[0].block) || isSmall(st[0].block) && !isWindow(st[0].block) || st[0].block === 'air' || /stairs$|slab$/.test(st[0].block)) continue;
        const used = cells.filter(([x, z]) => at(0, x, z) === ch), out = used.filter(c => rim(c, 0)).length;
        if (used.length >= 4 && out > used.length * 0.5) d.columns[ch] = isWindow(st[0].block) ? [{ block: d.base?.block || 'planks' }, st[0], st[0], { block: d.base?.block || 'planks' }] : [st[0], ...Array(3).fill(st.at(-1).block === 'air' || isWindow(st.at(-1).block) ? st[0] : st.at(-1))];
    }
    // floor drawn with the letter of a wall: a thick lump of wall inside the building is a room
    d.plans.forEach((rows, i) => {
        const lump = cells.filter(([x, z]) => wall(at(i, x, z)) && [-1, 0, 1].every(a => [-1, 0, 1].every(b => at(i, x + a, z + b) !== SKIP)) && [[0, 0], [-1, 0], [0, -1], [-1, -1]].some(([a, b]) => [[0, 0], [1, 0], [0, 1], [1, 1]].every(([p, q]) => wall(at(i, x + a + p, z + b + q)))));
        if (lump.length >= 6) for (const [x, z] of lump) set(i, x, z, OPEN);
    });
    // a storey that was ordered but not drawn is the one below again, without its door, porch and furniture
    const plainWall = i => { const n = {}; for (const ch of d.plans[i].join('')) if (wall(ch) && !d.columns[ch].some(b => isWindow(b.block)) && !/log$/.test(first(ch))) n[ch] = (n[ch] || 0) + 1; return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] || Object.keys(d.columns).find(wall); };
    const shut = ch => wall(ch) || isDoor(first(ch));
    const indoor = []; // per storey: squares inside the walls
    const heal = i => {
        // what can something two or three squares wide not reach from outside? That is the inside, and any gap in its edge is a mistake
        for (const s of [1, 2, 3, 4, 5]) {
            const M = 5, seen = new Set(), out = new Set(), queue = [[-M, -M]], clear = (x, z) => { for (let a = 0; a < s; a++) for (let b = 0; b < s; b++) if (shut(at(i, x + a, z + b))) return false; return true; };
            seen.add(`${-M},${-M}`);
            while (queue.length) {
                const [x, z] = queue.pop();
                for (let a = 0; a < s; a++) for (let b = 0; b < s; b++) out.add(`${x + a},${z + b}`);
                for (const [dx, dz] of SIDES) { const a = x + dx, b = z + dz, k = `${a},${b}`; if (a < -M || b < -M || a > width + M - s || b > depth + M - s || seen.has(k) || !clear(a, b)) continue; seen.add(k); queue.push([a, b]); }
            }
            const inside = cells.filter(([x, z]) => !out.has(`${x},${z}`) && !shut(at(i, x, z)));
            if (inside.length < (i ? 4 : 6)) continue;
            const edge = inside.filter(([x, z]) => SIDES.some(([dx, dz]) => out.has(`${x + dx},${z + dz}`) && !shut(at(i, x + dx, z + dz))));
            if (inside.length - edge.length < (i ? 4 : 6)) continue;
            const brick = plainWall(i);
            if (!brick) return new Set();
            for (const [x, z] of edge) set(i, x, z, brick);
            const left = new Set(edge.map(String));
            for (const [x, z] of inside) if (!left.has(`${x},${z}`) && at(i, x, z) === SKIP) set(i, x, z, OPEN);
            return new Set(inside.map(String).filter(k => !left.has(k)));
        }
        // a whole side left open: wall up the rim of everything that was drawn as floor
        const brick = plainWall(i), floorish = cells.filter(([x, z]) => at(i, x, z) !== SKIP && !shut(at(i, x, z))), rim = floorish.filter(([x, z]) => SIDES.some(([dx, dz]) => at(i, x + dx, z + dz) === SKIP));
        if (!brick || floorish.length - rim.length < 6) return new Set();
        for (const [x, z] of rim) set(i, x, z, brick);
        const gone = new Set(rim.map(String));
        return new Set(floorish.map(String).filter(k => !gone.has(k)));
    };
    const solidBlock = i => { // drawn as one lump of wall: hollow it out
        const core = cells.filter(([x, z]) => [-1, 0, 1].every(a => [-1, 0, 1].every(b => at(i, x + a, z + b) !== SKIP)));
        if (core.length < 6) return new Set();
        for (const [x, z] of core) if (wall(at(i, x, z))) set(i, x, z, OPEN);
        return heal(i);
    };
    indoor[0] = heal(0);
    if (!indoor[0].size) indoor[0] = solidBlock(0);
    for (let i = 1; i < Math.min(8, Math.max(d.plans.length, Math.min(storeys, 4))) && indoor[0].size > 8; i++) {
        const drawn = d.plans[i];
        if (drawn) {
            indoor[i] = heal(i);
            if (indoor[i].size) continue;
            if (i >= storeys) { if (![...drawn.join('')].some(wall)) d.plans.length = i; continue; } // a lone tower top or battlement may stay
        }
        const brick = plainWall(i - 1), low = indoor[i - 1];
        if (!brick || !low?.size) break;
        d.plans[i] = (d.plans[i - 1].map((row, z) => [...row].map((ch, x) => (low.has(`${x},${z}`) ? OPEN : isDoor(first(ch)) ? brick : wall(ch) ? ch : SKIP)).join('')));
        indoor[i] = new Set(low);
    }
    // a tower that was ordered but not drawn: five by five, on the corner of the house that has most room around it, two storeys higher
    const covered = i => cells.filter(([x, z]) => at(i, x, z) !== SKIP).length;
    if (/\btowers?\b|turret/i.test(brief) && indoor[0].size > 12 && d.plans.length < MAX_PLANS - 1 && (d.plans.length < 2 || covered(d.plans.length - 1) > covered(0) * 0.5)) {
        const top = d.plans.length - 1, brick = plainWall(top), T = 5, spots = [];
        for (let x = 0; x + T <= width; x++) for (let z = 0; z + T <= depth; z++) {
            let rimmed = 0, inner = 0;
            const gaps = [];
            for (let a = 0; a < T; a++) for (let b = 0; b < T; b++) { const edge = !a || !b || a === T - 1 || b === T - 1, on = d.plans.every((_, i) => at(i, x + a, z + b) !== SKIP); if (!on) { gaps.push([x + a, z + b]); if (!edge || gaps.length > 2) rimmed = -99; } else if (edge) rimmed += shut(at(top, x + a, z + b)) ? 1 : 0; else if (d.plans.every((_, i) => indoor[i]?.has(`${x + a},${z + b}`))) inner++; }
            if (rimmed >= 7 && inner >= 6) spots.push([rimmed + inner, x, z, gaps]);
        }
        const spot = spots.sort((p, q) => q[0] - p[0])[0];
        if (spot && brick) {
            for (const [x, z] of spot[3]) d.plans.forEach((_, i) => set(i, x, z, brick)); // a corner that was cut off
            const [, x0, z0] = spot, ring = (x, z) => x >= x0 && z >= z0 && x < x0 + T && z < z0 + T, edge = (x, z) => ring(x, z) && (x === x0 || z === z0 || x === x0 + T - 1 || z === z0 + T - 1);
            for (let n = 0; n < 2; n++) { const i = d.plans.length; d.plans.push(Array.from({ length: depth }, (_, z) => Array.from({ length: width }, (_, x) => (edge(x, z) ? brick : ring(x, z) ? OPEN : SKIP)).join(''))); indoor[i] = new Set(cells.filter(([x, z]) => ring(x, z) && !edge(x, z)).map(String)); }
        }
    }
    const named = stack => { const same = Object.keys(d.columns).find(c => JSON.stringify(d.columns[c]) === JSON.stringify(stack)); if (same) return same; const c = spare(); if (c) d.columns[c] = stack; return c; };
    // a front door with room to walk on both sides
    if (indoor[0].size) {
        const inn = (x, z) => indoor[0].has(`${x},${z}`), way = ([x, z]) => SIDES.find(([dx, dz]) => inn(x - dx, z - dz) && !inn(x + dx, z + dz) && !shut(at(0, x + dx, z + dz)));
        let doors = cells.filter(c => isDoor(first(at(0, ...c))) && way(c));
        if (!doors.length) {
            const score = c => { const [dx, dz] = way(c); return (dz === 1 ? 0 : dx ? 20 : 40) + Math.abs(dz ? c[0] - width / 2 : c[1] - depth / 2) + (/log$/.test(first(at(0, ...c))) ? 5 : 0) - (at(0, c[0] + dx, c[1] + dz) === OPEN ? 8 : 0); };
            const best = cells.filter(c => wall(at(0, ...c)) && way(c)).sort((a, b) => score(a) - score(b))[0];
            if (best) { const over = d.columns[at(0, ...best)].slice(2, 4).map(b => (isWindow(b.block) ? { block: d.columns[plainWall(0)][3]?.block || 'planks' } : b)), ch = named([{ block: 'door' }, { block: 'door' }, ...over]); if (ch) { set(0, ...best, ch); doors = [best]; } }
        }
        for (const c of doors) {
            const [dx, dz] = way(c), [x, z] = c;
            if (at(0, x - dx, z - dz) !== OPEN) set(0, x - dx, z - dz, OPEN);
            const step = at(0, x + dx, z + dz);
            if (step !== OPEN && step !== SKIP && first(step) !== 'air') set(0, x + dx, z + dz, OPEN);
        }
        // a porch that was ordered but not drawn: three squares in front of the door, a post at each end
        const outside = cells.filter(([x, z]) => at(0, x, z) === OPEN && !inn(x, z)).length, post = doors.length && outside < 3 && named(Array(3).fill({ block: 'fence' }));
        if (porch && post) {
            const [x, z] = doors[0], [dx, dz] = way(doors[0]) || [0, 1], spot = (k, out) => [x + dx * out + (dz ? k : 0), z + dz * out + (dx ? k : 0)];
            const free = c => c[0] >= 0 && c[1] >= 0 && c[0] < width && c[1] < depth && [SKIP, OPEN].includes(at(0, ...c));
            const out = [1, 2].find(o => [-1, 0, 1].every(k => free(spot(k, o))));
            if (out) {
                for (let o = 1; o <= out; o++) for (const k of [-1, 0, 1]) if (free(spot(k, o))) set(0, ...spot(k, o), OPEN);
                for (const k of [-2, 2]) if (free(spot(k, out))) set(0, ...spot(k, out), post);
            }
        }
    }
    // doors that open onto a drop become windows, and of a row of doors no more than a double door stays
    const doorAt = (i, x, z) => isDoor(first(at(i, x, z))), pane = named([{ block: d.columns[plainWall(0)]?.[0]?.block || 'planks' }, { block: 'glass_pane' }, { block: 'glass_pane' }, { block: d.columns[plainWall(0)]?.[0]?.block || 'planks' }]);
    for (let i = 1; i < d.plans.length && pane; i++) for (const [x, z] of cells) if (doorAt(i, x, z) && SIDES.some(([dx, dz]) => at(i, x + dx, z + dz) === SKIP)) set(i, x, z, pane);
    d.plans.forEach((rows, i) => {
        const brick = plainWall(i);
        for (const [x, z] of cells) for (const [dx, dz] of [[1, 0], [0, 1]]) {
            if (!brick || !doorAt(i, x, z) || doorAt(i, x - dx, z - dz)) continue;
            let n = 1;
            while (doorAt(i, x + dx * n, z + dz * n)) n++;
            if (n > 2) for (let k = 0; k < n; k++) if (k !== n >> 1) set(i, x + dx * k, z + dz * k, brick);
        }
    });
    // a ladder between every two storeys people can stand on
    for (let i = 1; i < d.plans.length; i++) {
        if (cells.filter(([x, z]) => at(i, x, z) === OPEN).length < 3) continue;
        if (cells.some(([x, z]) => first(at(i, x, z)) === 'ladder' && first(at(i - 1, x, z)) === 'ladder')) continue;
        const lone = k => cells.find(([x, z]) => first(at(k, x, z)) === 'ladder' && at(k === i ? i - 1 : i, x, z) === OPEN);
        const fits = ([x, z]) => [OPEN].includes(at(i - 1, x, z)) && at(i, x, z) === OPEN && SIDES.some(([dx, dz]) => wall(at(i - 1, x + dx, z + dz)) && wall(at(i, x + dx, z + dz))) && !SIDES.some(([dx, dz]) => isDoor(first(at(i - 1, x + dx, z + dz)))) && SIDES.filter(([dx, dz]) => at(i - 1, x + dx, z + dz) === OPEN).length;
        const roomy = ([x, z]) => [i - 1, i].every(k => indoor[k]?.has(`${x},${z}`)) && SIDES.some(([dx, dz]) => wall(at(i - 1, x + dx, z + dz)) && wall(at(i, x + dx, z + dz)));
        const spot = lone(i - 1) || lone(i) || cells.filter(fits).sort((a, b) => SIDES.filter(([dx, dz]) => wall(at(i, b[0] + dx, b[1] + dz))).length - SIDES.filter(([dx, dz]) => wall(at(i, a[0] + dx, a[1] + dz))).length)[0] || cells.find(roomy);
        if (!spot) continue;
        let ch = Object.keys(d.columns).find(c => first(c) === 'ladder' && d.columns[c].length === 1);
        if (!ch) d.columns[ch = spare()] = [{ block: 'ladder' }];
        set(i, spot[0], spot[1], ch);
        set(i - 1, spot[0], spot[1], ch);
    }
    // furniture that was asked for, and something in rooms left empty
    const furnish = (i, block) => {
        const spot = cells.filter(([x, z]) => at(i, x, z) === OPEN && indoor[i]?.has(`${x},${z}`) && SIDES.some(([dx, dz]) => wall(at(i, x + dx, z + dz))) && !SIDES.some(([dx, dz]) => isDoor(first(at(i, x + dx, z + dz))) || first(at(i, x + dx, z + dz)) === 'ladder') && SIDES.filter(([dx, dz]) => at(i, x + dx, z + dz) === OPEN).length >= 2)
            .sort((a, b) => ((a[0] * 7 + a[1] * 13 + block.length) % 11) - ((b[0] * 7 + b[1] * 13 + block.length) % 11))[0], ch = spot && named([{ block }]);
        if (ch) set(i, spot[0], spot[1], ch);
        return !!ch;
    };
    // where it belongs, else on another floor, else in place of some other piece of furniture
    const mustHave = (i, block) => {
        if ([i, ...d.plans.keys()].some(k => furnish(k, block))) return;
        for (const k of [i, ...d.plans.keys()]) {
            const spot = cells.find(([x, z]) => { const st = d.columns[at(k, x, z)]; return indoor[k]?.has(`${x},${z}`) && st?.length <= 2 && !/ladder|bed$|door$/.test(st[0].block) && SIDES.some(([dx, dz]) => at(k, x + dx, z + dz) === OPEN); }), ch = spot && named([{ block }]);
            if (ch) { set(k, spot[0], spot[1], ch); return; }
        }
    };
    // crammed full: take out what there is most of, until people can walk around in it
    d.plans.forEach((rows, i) => {
        const room = cells.filter(([x, z]) => indoor[i]?.has(`${x},${z}`)), want = Math.min(room.length, Math.max(i ? 4 : 6, room.length * 0.45));
        while (room.filter(([x, z]) => at(i, x, z) === OPEN).length < want) {
            const n = {};
            for (const [x, z] of room) { const ch = at(i, x, z); if (ch !== OPEN && first(ch) !== 'ladder') n[ch] = (n[ch] || 0) + 1; }
            const most = Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0], spot = room.filter(([x, z]) => at(i, x, z) === most).sort((a, b) => SIDES.filter(([dx, dz]) => wall(at(i, a[0] + dx, a[1] + dz))).length - SIDES.filter(([dx, dz]) => wall(at(i, b[0] + dx, b[1] + dz))).length)[0];
            if (!spot) break;
            set(i, ...spot, OPEN);
        }
    });
    const blocks = () => new Set(d.plans.flatMap(rows => [...rows.join('')]).flatMap(ch => (d.columns[ch] || []).map(b => b.block)));
    for (const [word, block] of ASKED) if (word.test(brief) && ![...blocks()].some(b => block.test(b))) mustHave(/bed/.test(word.source) ? d.plans.length - 1 : 0, /bed/.test(word.source) ? 'bed' : /book/.test(word.source) ? 'bookshelf' : /kitchen/.test(word.source) ? 'smoker' : /smith/.test(word.source) ? 'anvil' : 'barrel');
    d.plans.forEach((rows, i) => {
        const room = indoor[i]?.size || 0, stuff = cells.filter(([x, z]) => indoor[i]?.has(`${x},${z}`) && at(i, x, z) !== OPEN && first(at(i, x, z)) !== 'ladder').length;
        if (room > 8 && stuff < 2) for (const b of [['bed', 'chest', 'bookshelf'], ['barrel', 'crafting_table', 'bookshelf'], ['bookshelf', 'lectern', 'chest']][(i + width) % 3]) furnish(i, b);
    });
    // windows on every side of every storey, between pieces of wall and never in a corner
    const glass = ch => d.columns[ch]?.some(b => isWindow(b.block)), openings = new Map();
    const opened = ch => { if (!openings.has(ch)) { const name = spare(); d.columns[name] = d.columns[ch].map((b, k) => (k === 1 || k === 2 && d.columns[ch].length > 3 ? { block: 'glass_pane' } : b)); openings.set(ch, name); } return openings.get(ch); };
    for (let i = 0; i < d.plans.length; i++) for (const [dx, dz] of SIDES) {
        const along = dx ? [0, 1] : [1, 0], outer = ([x, z]) => wall(at(i, x, z)) && at(i, x + dx, z + dz) === SKIP && at(i, x - dx, z - dz) !== SKIP && !wall(at(i, x - dx, z - dz));
        const face = cells.filter(outer);
        if (face.length < 3 || face.some(([x, z]) => glass(at(i, x, z)))) continue;
        let last = -9;
        for (const [x, z] of face) {
            const pos = dx ? z : x, beside = [1, -1].every(k => wall(at(i, x + along[0] * k, z + along[1] * k)) && !glass(at(i, x + along[0] * k, z + along[1] * k)));
            if (!beside || pos - last < 3 || /log$/.test(first(at(i, x, z))) || spare() === undefined) continue;
            set(i, x, z, opened(at(i, x, z)));
            last = pos;
        }
    }
    // the margin that was not needed goes again
    const bare = rows => rows.every(r => /^\.*$/.test(r.replaceAll(SKIP, '.')));
    if (porch) {
        while (d.plans[0].length > 5 && bare(d.plans.map(rows => rows[0]))) d.plans = d.plans.map(rows => rows.slice(1));
        while (d.plans[0].length > 5 && bare(d.plans.map(rows => rows.at(-1)))) d.plans = d.plans.map(rows => rows.slice(0, -1));
        while (d.plans[0][0].length > 5 && d.plans.every(rows => rows.every(r => r[0] === SKIP))) d.plans = d.plans.map(rows => rows.map(r => r.slice(1)));
        while (d.plans[0][0].length > 5 && d.plans.every(rows => rows.every(r => r.at(-1) === SKIP))) d.plans = d.plans.map(rows => rows.map(r => r.slice(0, -1)));
    }
    return d;
}
// Take one line out of a plan that is slightly too big for its plot: the one whose neighbour is the same.
export function shrink(d, width, depth) {
    d = { ...d, plans: d.plans.map(rows => [...rows]) };
    const lineX = x => d.plans.map(rows => rows.map(r => r[x]).join('')).join('|'), lineZ = z => d.plans.map(rows => rows[z]).join('|');
    // how much would be lost: nothing if the line is outside or the same as its neighbour, otherwise as little as possible
    const loss = (line, next) => (/^[.|]*$/.test(line) ? 0 : 1 + [...line].filter((ch, k) => ch !== next[k]).length);
    for (let n = 0; n < 6 && d.plans[0][0].length > width; n++) { const w = d.plans[0][0].length, x = [...Array(w - 1).keys()].sort((a, b) => loss(lineX(a), lineX(a + 1)) - loss(lineX(b), lineX(b + 1)))[0]; d.plans = d.plans.map(rows => rows.map(r => r.slice(0, x) + r.slice(x + 1))); }
    for (let n = 0; n < 6 && d.plans[0].length > depth; n++) { const z = [...Array(d.plans[0].length - 1).keys()].sort((a, b) => loss(lineZ(a), lineZ(a + 1)) - loss(lineZ(b), lineZ(b + 1)))[0]; d.plans = d.plans.map(rows => rows.filter((_, k) => k !== z)); }
    return d;
}

// Give every room a way in: move furniture out of doorways, then cut openings through the walls. Doors to the outside, plain gaps inside.
export function openRooms(d) {
    d = { ...d, columns: { ...d.columns }, plans: [...d.plans] };
    // iron doors need redstone, and a door is two blocks high
    for (const [ch, stack] of Object.entries(d.columns)) if (isDoor(stack[0]?.block || '')) d.columns[ch] = stack.map((b, k) => (!isDoor(b.block) ? b : k > 1 ? { block: 'planks' } : /iron/.test(b.block) ? { ...b, block: 'door' } : b));
    const set = (i, x, z, ch) => { d.plans[i] = d.plans[i].map((row, n) => (n === z ? row.slice(0, x) + ch + row.slice(x + 1) : row)); };
    const at = (i, x, z) => d.plans[i]?.[z]?.[x] ?? SKIP;
    const first = ch => d.columns[ch]?.[0]?.block || '';
    const isWall = ch => (d.columns[ch]?.length || 0) >= 3 && !isSmall(first(ch)) && first(ch) !== 'air';
    const changes = [];
    for (let n = 0; n < 12; n++) {
        const { lost, reached } = unreachable(d), outdoors = unreachable(d, false).reached; // a porch is reached without any door
        if (!lost.length) break;
        let best = null;
        for (const { i, x, z } of lost) for (const [dx, dz] of SIDES) {
            const ch = at(i, x + dx, z + dz), far = at(i, x + 2 * dx, z + 2 * dz);
            if (ch === OPEN || ch === SKIP || first(ch) === 'ladder') continue;
            const next = [i, x + 2 * dx, z + 2 * dz], inside = far === OPEN && reached(...next) && !outdoors(...next), outside = i === 0 && (far === SKIP || far === OPEN && outdoors(...next));
            let cost = null;
            if (isDoor(first(ch))) { if (far !== OPEN && far !== SKIP && !isWall(far) && first(far) !== 'ladder') cost = 0; } // something stands in the doorway
            else if (!isWall(ch)) cost = inside ? 1 : 6;
            else if (inside) cost = 2;
            else if (outside) cost = far === OPEN ? 3.5 : 5; // a door belongs on the porch
            if (cost === null) continue;
            if (isWall(ch)) cost += (/log$/.test(first(ch)) ? 1 : 0) + (d.columns[ch].some(b => isWindow(b.block)) ? 1.5 : 0);
            if (!best || cost < best.cost) best = { cost, i, x: x + dx, z: z + dz, dx, dz, ch, inside, door: isDoor(first(ch)) };
        }
        if (!best) break;
        const { i, x, z, ch } = best;
        if (best.door) { set(i, x + best.dx, z + best.dz, OPEN); changes.push(`cleared a doorway on floor ${i + 1}`); continue; }
        if (!isWall(ch)) { set(i, x, z, OPEN); changes.push(`moved ${first(ch)} out of the way on floor ${i + 1}`); continue; }
        const over = d.columns[ch].slice(2).map(b => (isWindow(b.block) ? { block: 'planks' } : b)), way = { block: best.inside ? 'air' : 'door' };
        const stack = [way, way, ...over], same = Object.keys(d.columns).find(c => JSON.stringify(d.columns[c]) === JSON.stringify(stack));
        const name = same || [...'0123456789$%^&*~+?abcdefghijklmnopqrstuvwxyz'].find(c => !d.columns[c]);
        d.columns[name] = stack;
        set(i, x, z, name);
        changes.push(`cut a ${best.inside ? 'doorway' : 'front door'} on floor ${i + 1}`);
    }
    return { design: d, changes };
}

// what it takes to build, by block name (a door is two cells but one item)
// a dark room spawns monsters: if the model forgot a light, stand a torch in the corner furthest from the door
export function addLight(d) {
    const { cells, open } = expand(d);
    if ([...cells.values()].some(c => isLight(c.block) && c.y > 0)) return d;
    const door = [...cells.values()].find(c => isDoor(c.block));
    const spot = [...open].map(k => k.split(',').map(Number)).filter(([x, y, z]) => y === 1 && cells.has(key(x, 0, z)))
        .sort((a, b) => Math.hypot(b[0] - door.x, b[2] - door.z) - Math.hypot(a[0] - door.x, a[2] - door.z))[0];
    if (!spot) return d;
    const ch = [...'!$%^&*~+?'].find(c => !d.columns[c]);
    const row = [...d.plans[0][spot[2]]];
    row[spot[0]] = ch;
    const ground = [...d.plans[0]];
    ground[spot[2]] = row.join('');
    return { ...d, plans: [ground, ...d.plans.slice(1)], columns: { ...d.columns, [ch]: [{ block: 'torch' }] } };
}

export function materials(d) {
    const need = {};
    for (const c of expand(d).cells.values()) need[c.block] = (need[c.block] || 0) + (isDoor(c.block) ? 0.5 : 1);
    return Object.fromEntries(Object.entries(need).map(([k, v]) => [k, Math.ceil(v)]).sort((a, b) => b[1] - a[1]));
}

const words = c => [c.block, c.facing, c.half, c.axis].filter(Boolean).join(' ');
export function show(d) {
    return `TITLE: ${d.title}\nCOLUMNS\n${Object.entries(d.columns).map(([ch, st]) => `${ch} = ${st.map(words).join(', ')}`).join('\n')}\n` +
        d.plans.map((rows, i) => {
            const same = k => d.plans[k] && d.plans[k].join('\n') === rows.join('\n');
            if (i && same(i - 1)) return '';
            let end = i;
            while (same(end + 1)) end++;
            return `PLAN ${i + 1}${end > i ? `-${end + 1}` : ''}\n${rows.map(r => [...r].join(' ')).join('\n')}\n`;
        }).join('') +
        `FLOOR: ${words(d.floor || { block: 'planks' })}\nBASE: ${words(d.base || d.floor || { block: 'planks' })}\n` +
        (d.roof ? `ROOF: ${d.roof.style} ridge=${d.roof.ridge} stairs=${d.roof.stairs} fill=${d.roof.fill} overhang=${d.roof.overhang}${d.roof.trim ? ` trim=${d.roof.trim}` : ''}\n` : '') +
        (d.tower ? `TOWER ROOF: ${d.tower.style} stairs=${d.tower.stairs} fill=${d.tower.fill}\n` : '') + (d.details?.length ? `DETAILS: ${d.details.join(', ')}\n` : '') + 'END\n';
}

const RULES = `You are an architect who designs Minecraft buildings. You draw one floor plan seen from above. Every character on the plan stands for a whole column of blocks, listed from the floor up. Reply with the design only, in this format:
TITLE: <name>
COLUMNS
<character> = <block>, <block>, <block>
PLAN 1
<rows>
FLOOR: <block inside>
BASE: <block under the outer walls>
ROOF: <gable|hip|flat> ridge=<x|z> stairs=<stairs block> fill=<full block> overhang=<0|1>
END

How it works:
- Put one space between characters in a row. Rows go north to south, characters go west to east. Every row has the same number of characters.
- "${OPEN}" is an empty square inside the building or on its porch. "${SKIP}" is outside. Both are built in; do not list them.
- A wall column lists its blocks from the bottom up, 4 of them, and reaches the roof. Windows are wall columns with glass_pane in the middle. Outer walls need full blocks, because fences and cobblestone_wall leave gaps. A door column starts with door, door and continues with wall blocks above.
- Furniture is a column too, usually one block. Posts of a porch are columns of fence or log. Use air for a gap in a column.
- The floor, the base and the whole roof are built for you from the FLOOR, BASE and ROOF lines. The main house and each wing get their own roof, and a porch gets a low one. Every square that is not "${SKIP}" is covered.
- For a second storey add PLAN 2 after PLAN 1 on the same grid, with "${SKIP}" where the building stays low, and a ladder column in the same spot on both.
- A block can be followed by a direction (north, south, east, west), for example for which way a door, bed, ladder or stairs faces.
- Wood can be written as just planks, log, stairs, slab, fence, door or bed; the builder uses the wood it has.

What makes a building good:
- A shape with depth: a wing, a porch, an inset door, posts standing out from the wall. Not a plain box.
- Corners and frame in one material, wall panels in another, a heavier base.
- Windows spaced evenly along every side, with frame between them.
- A roof that hangs over the walls. A main house of 7 or 9 squares across with a narrower wing on one side looks best.
- An inside laid out for its purpose, with a clear path from the door to everything.`;

// What else there is when blocks cost nothing: more storeys, towers, other roofs, trimmings.
const RICH = `

This building is made in creative mode, so any block can be used and size is no problem. These are possible as well:
- More storeys: PLAN 2, PLAN 3 and so on, or one drawing for several equal storeys with PLAN 2-4. A tower is a small part that keeps going on the higher plans while the rest is "${SKIP}" there. Every storey that people use needs the ladder column in the same spot as the storey below.
- ROOF can also be battlement (a flat fortified top), spire (steep and pointed), dome (round) or flat. Add trim=<stairs block> to give the edge of a gable another material.
- TOWER ROOF: <spire|dome|battlement|hip> stairs=<stairs block> fill=<full block>   gives the towers their own roof.
- DETAILS: <any of shutters, flower boxes, chimney, banners>   added to the outside for you.
- Put these lines after ROOF. Fill large rooms with furniture that shows what the building is for.`;

// The same, for a builder in survival who has all the time in the world but digs for every block.
const BIG = `

This is a landmark, built over many days, so size is fine. These are possible as well:
- More storeys: PLAN 2 and PLAN 3 on the same grid. A tower is a small part that keeps going on the higher plans while the rest is "${SKIP}" there. Every storey that people use needs the ladder column in the same spot as the storey below.
- ROOF can also be battlement (a flat fortified top) or hip. TOWER ROOF: <battlement|hip|spire> stairs=<stairs block> fill=<full block> gives the towers their own roof. Put that line after ROOF.
- Fill large rooms with furniture that shows what the building is for.`;

// Draw, check, send the mistakes back. `ask(system, turns)` is one model call; `refs` are texts from blueprints/.
export async function designBuilding({ ask, brief, stock = '', refs = [], isBlock, tries = 6, log = () => {}, rich = false, big = false, extra = '', check = () => [], room = null, storeys = 1, from = null }) {
    const system = RULES + (rich ? RICH : big ? BIG : '') + (refs.length ? `\n\nTwo houses by other architects, shown as a floor plan and as seen from the front and side. Study their proportions, framing and depth, then design your own with a different layout.\n\n${refs.join('\n')}` : '');
    const turns = [{ role: 'user', content: `Design this building: ${brief}\n${stock ? `Materials on hand or easy to get: ${stock}\n` : ''}${extra || 'Keep it between 7 and 13 blocks on each side.'}` }];
    if (storeys < 2) storeys = /three|3[- ]stor/i.test(brief) ? 3 : /two[- ]?stor|2[- ]stor|two floors|upstairs|second (floor|storey|story)|upper (floor|storey)|tower/i.test(brief) ? 2 : 1;
    let best = null, last = null;
    if (from) { last = from.design; turns.push({ role: 'assistant', content: show(last) }, { role: 'user', content: from.say }); } // a building that stands, to be drawn better
    for (let i = 0; i < tries; i++) {
        const text = await ask(system, turns);
        let problems, d = null, opened = [];
        try {
            d = parseDesign(text.replace(/[\s\S]*<\/think>/, ''), last);
            last = d;
            d = mend(d, isBlock, { storeys, brief }); { if (room && d.plans.every(p => p) && (d.plans[0][0].length > room[0] || d.plans[0].length > room[1])) d = mend(shrink(d, ...room), isBlock, { storeys, brief }); }
            if (checkDesign(d, isBlock, brief).some(p => /open to the outside|closed-in room/.test(p))) d = sealRoom(d);
            problems = checkDesign(d, isBlock, brief);
            if (rich && d.plans.length > 1 && problems.some(p => /has an opening \d+ blocks up/.test(p))) { const lid = { ...d, details: [...(d.details || []), 'ceiling'] }, left = checkDesign(lid, isBlock, brief); if (!left.some(p => /has an opening/.test(p))) { d = lid; problems = left; } }
            problems = problems.filter(p => !(i ? /plain box|looks squashed|costs far|windows on the ground/ : /looks squashed|costs far|windows on the ground/).test(p));
            if (!problems.length || !/PLAN|COLUMNS|ROOF|Size|empty/.test(problems[0])) problems.push(...check(d));
            if (!problems.length) {
                let r = openRooms(d), still = unreachable(r.design).lost.length;
                if (!still && checkDesign(r.design, isBlock, brief).some(p => /The order asks for/.test(p))) { const again = mend(r.design, isBlock, { storeys, brief }); if (!unreachable(again).lost.length) r = { ...r, design: again }; } // a bed cleared out of a doorway needs another place
                if (still) problems = [`${still} floor squares can not be reached on foot. Every room needs a door or an opening into the next one.`];
                else if (!(problems = checkDesign(r.design, isBlock, brief).filter(p => !/plain box|looks squashed|costs far|windows on the ground/.test(p))).length) { d = r.design; opened = r.changes; }
            }
        } catch (err) { problems = [err.message]; }
        log(`design try ${i + 1}: ${problems.length ? problems.join(' | ') + '\n' + (d ? show(d) : text) : 'ok'}${opened.length ? `\nmade a way in: ${opened.join(', ')}` : ''}`);
        if (d && (!best || problems.length < best.problems.length)) best = { design: problems.length ? d : addLight(d), problems, tries: i + 1 };
        if (!problems.length) return best;
        turns.length = 1;
        turns.push({ role: 'assistant', content: last ? show(last) : text }, { role: 'user', content: `Fix these problems and send the whole design again, keeping what already works:\n- ${problems.join('\n- ')}${from ? `\n\nWhat it was about: ${from.say}` : ''}` });
    }
    return best;
}
