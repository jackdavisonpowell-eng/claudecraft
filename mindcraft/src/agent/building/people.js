// Who lives in a town: a bed for everybody, work, places to go to, and a day. All of it is found in the blocks that really
// stand there, so nobody is ever sent to a place he cannot walk to. Pure planning: the game side is in people_pack.js.
import { rng } from './details.js';
import { SIDES } from './walk.js';

export const BED = 0, HOME = 1, WORK = 2, NOON = 3, EVENING = 4, PLAY = 5, WATCH = 6;
export const DOES = ['asleep', 'at home', 'at work', 'having lunch', 'out for the evening', 'playing', 'on watch'];
// furniture somebody can be busy at: what it is for decides sound and sparks in the pack
const CRAFT = [[/anvil$|smithing_table|grindstone|stonecutter/, 1], [/furnace$|smoker$/, 2], [/cauldron$|brewing_stand/, 3], [/bookshelf$|lectern|cartography_table|enchanting_table/, 4], [/^loom$/, 5], [/chest$|barrel$|shulker_box|decorated_pot/, 6], [/crafting_table|fletching_table|note_block|jukebox/, 7], [/composter|flower_pot|^potted_|hay_block|melon|pumpkin|^(wheat|carrots|potatoes|beetroots)$/, 8], [/button$|lever$|dispenser|dropper|hopper|target|redstone_lamp/, 7]];
const craftOf = b => CRAFT.find(([re]) => re.test(b || ''))?.[1] || 0;
const IS = { tavern: /\b(inn|tavern|taproom|ale ?house|pub|beer|brewery)\b/i, market: /\b(market|bazaar|trading hall|shop)\b/i, school: /\b(school|academy|library|archive|reading hall)\b/i, night: /\b(watchman|watch ?house|warden|wardens|lamplighter|guard|gate ?house)\b/i, outside: /\b(reed|fisher|eel|farmer|shepherd|gardener|sweeper|surveyor|cutter|forester|grower)/i };

// `walk` a Walk, `town` = { plots: [{ id, kind, x0, x1, z0, z1, y, machine? }], buildings: { id: { name, what, rooms } }, street(x, z) -> height or null,
// loose? } loose = a project: free shapes on open ground, where a building may have no roof and no bed, and where a machine may stand inside of a building (its plot has y1)
export function settlePeople(walk, town, { most = 90, seed = 1, log = () => {} } = {}) {
    const { land, nodes } = walk, rand = rng(`people${seed}`), name = (x, y, z) => land.name(x, y, z) || '', props = (x, y, z) => land.Block.fromStateId(land.at(x, y, z), 0).getProperties(), shuffle = l => { const a = [...l]; for (let i = a.length - 1; i > 0; i--) { const k = Math.floor(rand() * (i + 1)); [a[i], a[k]] = [a[k], a[i]]; } return a; };
    const roof = n => { for (let y = n.y + 2; y < n.y + 45; y++) if (land.name(n.x, y, n.z)) return true; return false; };
    // everything that hangs together with the streets; what does not is nobody's way. On wild land the ways go up and down with the ground
    let street = [];
    nodes.forEach((n, i) => { const y = town.street(n.x, n.z); if (y !== null && !n.door && (Math.abs(n.y - y - 1) <= 1 || (town.wild && Math.abs(n.y - y) < 15 && !roof(n)))) street.push(i); });
    const group = new Int32Array(nodes.length).fill(-1), sizes = new Map();
    for (const s of street) { if (group[s] >= 0) continue; const todo = [s]; let n = 0; group[s] = s; while (todo.length) { const i = todo.pop(); n++; for (const [j] of walk.links[i]) if (group[j] < 0) { group[j] = s; todo.push(j); } } sizes.set(s, n); }
    const main = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0], ok = i => i >= 0 && group[i] === main;
    street = street.filter(ok);
    if (!street.length) throw new Error('there are no streets to walk on');
    const isStreet = new Set(street), plotAt = new Map();
    for (const p of town.plots) for (let x = p.x0; x <= p.x1; x++) for (let z = p.z0; z <= p.z1; z++) plotAt.set(`${x},${z}`, p);
    const inside = (n, p) => n.x >= p.x0 && n.x <= p.x1 && n.z >= p.z0 && n.z <= p.z1 && n.y >= p.y - (p.root ? 1 : 5) && (!p.root || n.y <= p.y1 + 1);
    // a machine in a hall belongs to the hall: its way out is the door of the hall
    for (const p of town.plots) if (p.machine && town.loose) p.root = town.plots.filter(q => !q.machine && q.y <= p.y + 1 && q.y1 >= p.y1 - 2 && q.x0 <= p.x0 + 1 && q.x1 >= p.x1 - 1 && q.z0 <= p.z0 + 1 && q.z1 >= p.z1 - 1).sort((a, b) => (a.x1 - a.x0) * (a.z1 - a.z0) - (b.x1 - b.x0) * (b.z1 - b.z0))[0]?.id;
    // strangers do not cut through houses, and nobody tramples a garden when there is a road
    const fare = n => (isStreet.has(walk.at(n.x, n.y, n.z)) ? (town.loose && /^(grass_block|podzol|moss_block|sand|dirt)$/.test(name(n.x, n.y - 1, n.z)) ? 1.6 : 1) : plotAt.has(`${n.x},${n.z}`) ? 5 : 2.2);

    // ---- what there is to do, house by house
    const spots = [], taken = new Set(), free = (i, r = 1) => { const n = nodes[i]; for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) if (taken.has(`${n.x + a},${n.y},${n.z + b}`)) return false; return true; };
    const claim = s => { const n = nodes[s.cell]; taken.add(`${n.x},${n.y},${n.z}`); if (s.seat) taken.add(s.seat.join()); s.id = spots.length; spots.push(s); return s; };
    const seatBy = (i) => { // a chair: one stair block on its own, its open side to where somebody can step
        const n = nodes[i];
        for (const [dx, dz, side, yaw] of SIDES) {
            const x = n.x + dx, z = n.z + dz, b = name(x, n.y, z);
            if (!/_stairs$/.test(b) || Math.abs(n.h - n.y) > 0.1) continue;
            const q = props(x, n.y, z);
            if (q.half !== 'bottom' || q.facing !== side || q.shape !== 'straight' || walk.at(x, n.y + 1, z) < 0 || /_stairs$/.test(name(x + dx, n.y + 1, z + dz)) || /_stairs$/.test(name(n.x, n.y - 1, n.z))) continue;
            return { seat: [x, n.y, z], yaw: yaw > 0 ? yaw - 180 : yaw + 180 };
        }
        return null;
    };
    const thingBy = i => { const n = nodes[i]; let best = null; for (const [dx, dz, , yaw] of SIDES) for (const y of [n.y, n.y + 1]) { const k = craftOf(name(n.x + dx, y, n.z + dz)); if (k && (!best || (best.craft === 6 && k !== 6))) best = { craft: k, yaw, pitch: y === n.y ? 30 : 5, thing: name(n.x + dx, y, n.z + dz) }; } return best; };
    const houses = new Map();
    for (const p of town.plots) {
        const b = town.buildings[p.id] || { name: `house ${p.id}`, what: '', rooms: '' }, cells = [];
        nodes.forEach((n, i) => { if (ok(i) && inside(n, p) && !isStreet.has(i)) cells.push(i); });
        const still = i => !nodes[i].door && !nodes[i].climb && !nodes[i].touchy;
        const parts = town.plots.filter(q => q.root === p.id);
        let indoor = cells.filter(i => still(i) && roof(nodes[i]) && !parts.some(q => inside(nodes[i], q)));
        const open = town.loose && indoor.length <= 8; // a farm, a stand, a deck
        if (open) indoor = cells.filter(i => still(i) && nodes[i].y <= p.y + 9);
        const h = { id: p.id, plot: p, name: b.name, what: b.what, rooms: b.rooms || '', cells: new Set(cells), indoor, open, machine: p.machine, beds: [], people: [] };
        for (const i of indoor) { const n = nodes[i]; for (let a = -2; a <= 2; a++) for (let c = -2; c <= 2; c++) if (Math.abs(a) + Math.abs(c) <= 2 && /_bed$/.test(name(n.x + a, n.y, n.z + c))) { const q = props(n.x + a, n.y, n.z + c); if (q.part !== 'head') continue; const key = [n.x + a, n.y, n.z + c], old = h.beds.find(o => o.bed.join() === key.join()), far = Math.abs(a) + Math.abs(c); if (!old) h.beds.push({ bed: key, cell: i, far, yaw: SIDES.find(s => s[2] === q.facing)[3] }); else if (far < old.far) Object.assign(old, { cell: i, far }); } }
        if (indoor.length > 8) houses.set(p.id, h);
    }
    // where the house meets the street: the way out of most of its rooms
    const toStreet = walk.flood(street);
    for (const h of [...houses.values()].sort((a, b) => !!a.plot.root - !!b.plot.root)) {
        const ends = new Map();
        for (const i of h.indoor.filter((_, k) => k % 5 === 0)) { const g = toStreet.path(i)?.at(-1); if (g !== undefined) ends.set(g, (ends.get(g) || 0) + 1); }
        h.gate = [...ends].sort((a, b) => b[1] - a[1])[0]?.[0];
        const { plot: p } = h, near = n => n.x >= p.x0 - 7 && n.x <= p.x1 + 7 && n.z >= p.z0 - 7 && n.z <= p.z1 + 7;
        h.reach = h.gate === undefined ? null : walk.flood(h.gate, { fare: n => (near(n) ? (inside(n, p) || isStreet.has(walk.at(n.x, n.y, n.z)) ? 1 : 2) : Infinity) });
        if (!h.reach) { houses.delete(h.id); continue; }
        h.root = houses.get(p.root);
        if (h.root?.reach) { h.gate = h.root.gate; h.reach = h.root.reach; } else h.root = null;
        h.indoor = h.indoor.filter(i => h.reach.dist[i] < 160);
        h.beds = h.beds.filter(b => h.reach.dist[b.cell] < 160);
        h.is = k => IS[k].test(`${h.name} ${h.what}`) || (k === 'tavern' && /taproom|common room|long bar/i.test(h.rooms));
        h.public = town.loose ? !!h.machine || !h.beds.length || h.indoor.length > 350 : /landmark|large/.test(h.plot.kind);
    }
    // a place in a house, away from the others: at a piece of furniture, on a chair, or just standing
    const placeIn = (h, want = 'thing') => {
        const open = h.indoor.filter(i => free(i)), mine = spots.filter(s => s.room === h.id), far = i => Math.min(12, ...mine.map(s => Math.hypot(nodes[s.cell].x - nodes[i].x, nodes[s.cell].z - nodes[i].z, (nodes[s.cell].y - nodes[i].y) * 2)));
        let best = null;
        for (const i of open) {
            const seat = want === 'thing' ? null : seatBy(i), thing = seat || want === 'seat' ? null : thingBy(i), n = nodes[i];
            if (seat && taken.has(seat.seat.join())) continue;
            const room = walk.links[i].length, score = far(i) + (seat ? 9 : 0) + (thing ? (thing.craft === 6 ? 5 : 8) : 0) + room * 0.3 - Math.abs(n.y - h.plot.y - 1) * (want === 'thing' ? 0.15 : 0.5) + rand() * 2;
            if (!best || score > best.score) best = { score, i, seat, thing };
        }
        if (!best) return null;
        return claim({ cell: best.i, room: h.id, house: (h.root || h).id, gate: h.gate, ...(best.seat || best.thing || { yaw: Math.round(Math.atan2(-((h.plot.x0 + h.plot.x1) / 2 - nodes[best.i].x), (h.plot.z0 + h.plot.z1) / 2 - nodes[best.i].z) * 180 / Math.PI) }) });
    };

    // ---- outside: stalls, the square, benches, quiet corners of the streets
    const outside = (i, more) => claim({ cell: i, house: 0, gate: i, ...more });
    const stalls = [], customers = [], benches = [], around = [];
    for (const i of street) {
        const n = nodes[i];
        if (n.touchy) continue;
        if (/_wool$/.test(name(n.x, n.y + 2, n.z))) { const posts = [[1, 1], [1, -1], [-1, 1], [-1, -1]].filter(([a, b]) => /_(fence|wall)$/.test(name(n.x + a, n.y, n.z + b))).length; if (posts < 3) continue; const goods = SIDES.filter(([dx, dz]) => craftOf(name(n.x + dx, n.y, n.z + dz)) || land.name(n.x + dx, n.y, n.z + dz)), front = goods[0] || SIDES[2]; stalls.push({ cell: i, yaw: front[3], pitch: 10, craft: craftOf(name(n.x + front[0], n.y, n.z + front[1])) || 6, thing: name(n.x + front[0], n.y, n.z + front[1]), side: front }); }
        if (n.y !== Math.floor(n.h + 0.1)) continue;
        const seat = seatBy(i);
        if (seat) benches.push({ cell: i, ...seat });
        if (walk.links[i].length >= 4) for (const [dx, dz, , yaw] of SIDES) if (name(n.x + 2 * dx, n.y, n.z + 2 * dz) === 'water' && land.name(n.x + dx, n.y, n.z + dz)) { around.push({ cell: i, yaw, pitch: 25 }); break; }
    }
    for (const s of stalls) { const n = nodes[s.cell]; for (const [dx, dz, , yaw] of SIDES) if (land.name(n.x + dx, n.y, n.z + dz)) for (const off of [0, -1, 1]) { const x = n.x + dx * 2 + dz * off, z = n.z + dz * 2 + dx * off, j = walk.at(x, n.y, z); if (ok(j)) customers.push({ cell: j, yaw: yaw > 0 ? yaw - 180 : yaw + 180, pitch: 10, buys: s.thing }); } }
    const heart = town.heart || street.map(i => nodes[i]).reduce((s, n, _, l) => ({ x: s.x + n.x / l.length, z: s.z + n.z / l.length }), { x: 0, z: 0 }), fromHeart = i => Math.hypot(nodes[i].x - heart.x, nodes[i].z - heart.z);
    const square = street.filter(i => !nodes[i].touchy && fromHeart(i) < (town.round || 16) && walk.links[i].length >= 7), lanes = street.filter(i => !nodes[i].touchy && walk.links[i].length >= 3 && (town.loose || walk.links[i].length <= 6) && fromHeart(i) > 10);
    const pools = { customers: shuffle(customers), benches: shuffle(benches), around: shuffle(around), square: shuffle(square), lanes: shuffle(lanes) };
    const meet = []; // the second of two who stand together
    const outPlace = (kinds, near = null) => {
        for (const k of kinds) {
            if (k === 'square' && meet.length) { const m = meet.pop(); if (free(m.cell, 0)) return outside(m.cell, { yaw: m.yaw, talk: true }); }
            const list = pools[k], ranked = near === null ? list : [...list].sort((a, b) => Math.hypot(nodes[a.cell ?? a].x - near.x, nodes[a.cell ?? a].z - near.z) - Math.hypot(nodes[b.cell ?? b].x - near.x, nodes[b.cell ?? b].z - near.z));
            for (const c of ranked) {
                const i = c.cell ?? c;
                if (!free(i, k === 'customers' ? 0 : k === 'square' ? 2 : 1) || (c.seat && taken.has(c.seat.join()))) continue;
                if (k === 'square') { const n = nodes[i], [dx, dz, , yaw] = SIDES[Math.floor(rand() * 4)], j = walk.at(n.x + 2 * dx, n.y, n.z + 2 * dz); if (ok(j) && isStreet.has(j) && free(j, 0) && walk.straight(i, j)) { const s = outside(i, { yaw, talk: true }); meet.push({ cell: j, yaw: yaw > 0 ? yaw - 180 : yaw + 180 }); return s; } }
                return outside(i, typeof c === 'object' ? c : { yaw: Math.round(rand() * 360) - 180 });
            }
        }
        return null;
    };

    // ---- the people: one for every bed that can be walked to, but a dormitory does not outnumber the town
    const people = [];
    for (const h of houses.values()) for (const b of h.beds) { const p = { id: people.length, house: h, bed: b, slot: h.people.length }; h.people.push(p); people.push(p); }
    const wish = shuffle(people).filter(p => p.slot < (town.loose && !p.house.is('tavern') ? 30 : p.house.public ? 8 : 4)).sort((a, b) => a.slot - b.slot).slice(0, most), kept = new Set(wish);
    for (const h of houses.values()) h.people = h.people.filter(p => kept.has(p));
    const all = people.filter(p => kept.has(p));
    const tavern = [...houses.values()].filter(h => h.is('tavern')).sort((a, b) => b.public - a.public || b.indoor.length - a.indoor.length)[0] || null, schools = [...houses.values()].filter(h => h.is('school') && h.public);
    const publics = shuffle([...houses.values()].filter(h => h.public)).sort((a, b) => (b === tavern) - (a === tavern) || /landmark/.test(b.plot.kind) - /landmark/.test(a.plot.kind));
    // who is who: every third second bed is a child's, watchmen sleep by day, the rest work at home or elsewhere
    for (const h of houses.values()) h.people.forEach((p, i) => { p.role = i && (town.loose ? h !== tavern && h.beds.length > 3 && rand() < 0.22 : !h.public && h.people.length < 4 && rand() < 0.45) ? 'child' : null; });
    const grown = all.filter(p => !p.role), watch = Math.max(all.length > 8 ? 1 : 0, Math.round(all.length / 25));
    for (const p of [...grown.filter(q => q.house.is('night') && !q.slot), ...shuffle(grown.filter(q => q.slot))].slice(0, watch)) p.role = 'watch';
    const jobs = []; // places that need somebody
    for (const h of houses.values()) if (h.machine) jobs.push({ role: 'staff', at: h }); // a machine is no use without somebody at it
    if (tavern && !tavern.people.some(p => !p.role)) jobs.push({ role: 'keeper', at: tavern });
    for (const h of publics) if (h !== tavern && !h.machine && !h.people.some(p => !p.role)) jobs.push({ role: 'staff', at: h });
    stalls.slice(0, Math.max(1, Math.round(all.length / 12))).forEach((s, i) => jobs.splice(1 + i * 2, 0, { role: 'vendor', stall: s }));
    for (const h of publics) if (/landmark/.test(h.plot.kind)) jobs.push({ role: 'staff', at: h });
    if (tavern) jobs.push({ role: 'staff', at: tavern });
    if (town.loose) for (let n = 0; n < 2; n++) for (const h of publics) if (!h.machine && h !== tavern && h.people.length < 4 && h.indoor.length > 150) jobs.push({ role: 'staff', at: h }); // who lives in a tower works elsewhere
    for (const p of all) if (!p.role && !p.slot && p.house === tavern) p.role = 'keeper';
    const second = shuffle(all.filter(p => !p.role && p.slot)), first = shuffle(all.filter(p => !p.role && !p.slot && !p.house.public)), hands = [...second, ...first.slice(0, Math.floor(first.length * 0.45))];
    for (const j of jobs) { const p = hands.shift(); if (!p) break; p.role = j.role; p.at = j.at; p.stall = j.stall; }
    if (town.loose) for (const h of houses.values()) { // more work than beds: they sit the night out under the nearest real roof
        const have = all.filter(p => (p.at || (/child|watch|vendor/.test(p.role) ? null : p.house)) === h).length, middle = q => [(q.plot.x0 + q.plot.x1) / 2, (q.plot.z0 + q.plot.z1) / 2], lodge = h.root && !h.root.open ? h.root : h.open || h.machine ? [...houses.values()].filter(q => !q.open && !q.machine).sort((a, b) => Math.hypot(middle(a)[0] - middle(h)[0], middle(a)[1] - middle(h)[1]) - Math.hypot(middle(b)[0] - middle(h)[0], middle(b)[1] - middle(h)[1]))[0] || h : h, want = h.machine || h.open ? 1 : 1 + (h.indoor.length > 150) + (h.indoor.length > 400);
        for (let n = have; n < want && all.filter(p => !p.bed).length < 24; n++) { const p = { house: lodge, bed: null, slot: lodge.people.length, role: h === tavern && !n ? 'keeper' : 'staff', at: h === tavern && !n ? undefined : h }; lodge.people.push(p); all.push(p); }
    }
    all.forEach((p, i) => { p.id = i; });
    for (const p of all) p.role ||= p.house === tavern ? 'guest' : 'home'; // a room at the inn, and the day in town

    // ---- places for everybody, and the day
    for (const p of all) { p.trades = /vendor|keeper/.test(p.role) || (!p.slot && !p.at && p.house.is('market')) || (p.role === 'staff' && p.at.is('market')); if (p.bed) p.sBed = claim({ cell: p.bed.cell, house: p.house.id, gate: p.house.gate, bed: p.bed.bed, yaw: p.bed.yaw }); }
    for (const p of all) {
        const h = p.house, home = { x: nodes[h.gate].x, z: nodes[h.gate].z }, some = (n, f) => Array.from({ length: n }, f).filter(Boolean);
        p.sHome = some(2, (_, i) => placeIn(h, i ? 'any' : 'seat'));
        if (!p.sHome.length) p.sHome = [outPlace(['benches', 'lanes', 'square'], home)].filter(Boolean);
        p.sBed ||= p.sHome[0];
        p.sWork = p.role === 'child' ? some(2, () => (schools.length ? placeIn(schools[p.id % schools.length], 'any') : null)) : p.role === 'vendor' ? [outside(p.stall.cell, { yaw: p.stall.yaw, pitch: p.stall.pitch, craft: p.stall.craft, thing: p.stall.thing })] : p.role === 'watch' ? some(5, () => outPlace(['lanes'], { x: heart.x + (rand() - 0.5) * 120, z: heart.z + (rand() - 0.5) * 120 })) : p.role === 'guest' ? shuffle(publics.filter(q => q !== h)).slice(0, 3).map(q => placeIn(q, 'any')).filter(Boolean) : some(3, () => placeIn(p.at || h, 'thing'));
        if (!p.sWork.length) p.sWork = [...p.sHome];
        p.sOut = p.role === 'watch' ? [] : [outPlace([['customers', 'square'], ['square', 'around'], ['around', 'square'], ['benches', 'square']][p.id % 4].concat('lanes')), outPlace(p.id % 3 ? ['square', 'benches', 'lanes'] : ['lanes'], p.id % 3 ? null : home)].filter(Boolean);
        const visit = shuffle(publics.filter(q => q !== h && q !== p.at && q !== tavern)).sort((a, b) => Math.hypot(nodes[a.gate].x - home.x, nodes[a.gate].z - home.z) - Math.hypot(nodes[b.gate].x - home.x, nodes[b.gate].z - home.z))[p.id % 3];
        p.sVisit = p.role === 'child' || p.role === 'watch' || !visit ? [] : some(1, () => placeIn(visit, 'any'));
        p.sTavern = [];
    }
    for (const p of shuffle(all)) { // as many evenings at the tavern as it has room for
        if (tavern && !/child|keeper/.test(p.role) && p.at !== tavern && tavern.indoor.length / 4 > spots.filter(s => s.house === tavern.id).length) p.sTavern = [placeIn(tavern, 'seat')].filter(Boolean);
        p.late = p.sTavern.length && rand() < 0.4;
        day(p, rand);
    }
    const homeless = all.filter(p => !p.bed).length;
    log(`${all.length} people${homeless ? `, ${homeless} of them without a bed,` : ''} for ${people.length} beds in ${houses.size} houses; ${stalls.length} stalls, ${benches.length} benches; tavern: ${tavern?.name || 'none'}; ${Object.entries(all.reduce((c, p) => ((c[p.role] = (c[p.role] || 0) + 1), c), {})).map(([k, v]) => `${v} ${k}`).join(', ')}`);
    return { people: all, spots, houses, walk, fare, tavern, stalls };
}

// the day as pieces: [{ from, to, does, go: [[spot, weight, [shortest, longest stay]]] }] in ticks of the game's clock, 0 is six in the morning
function day(p, rand) {
    const jit = n => Math.round((rand() * 2 - 1) * n), out = [], all = (list, w, stay) => list.map(s => [s.id, w / list.length, stay]);
    const at = { from: 0 }, piece = (does, to, ...go) => { to = Math.round(to); if (to > at.from) out.push({ from: at.from, to: to - 1, does, go: go.flat().filter(g => g[1] > 0) }); at.from = to; };
    const LONG = [700, 2000], SHORT = [500, 1200], WHOLE = [1500, 2800], BED_ = p.sBed.bed ? BED : HOME, bed = all([p.sBed], 100, [4000, 9000]), home = w => all(p.sHome, w, SHORT), work = (w, stay = LONG) => all(p.sWork, w, stay), [a, b] = [p.sOut[0] ? [p.sOut[0]] : [], p.sOut[1] ? [p.sOut[1]] : []];
    if (p.role === 'watch') { piece(WATCH, 400 + jit(300), work(100, [100, 300])); piece(HOME, 1500, home(100)); piece(BED_, 10600 + jit(300), bed); piece(HOME, 12000 + jit(200), home(100)); piece(WATCH, 24000, work(100, [100, 300])); }
    else if (p.role === 'child') { piece(BED_, 900 + jit(400), bed); piece(HOME, 1900 + jit(300), home(100)); piece(WORK, 6000 + jit(400), work(85, SHORT), all(a, 15, SHORT)); piece(PLAY, 11500 + jit(500), all(a, 45, [60, 240]), all(b, 45, [60, 240]), home(10)); piece(HOME, 12900 + jit(300), home(100)); piece(BED_, 24000, bed); }
    else if (p.role === 'keeper') { piece(BED_, 1200 + jit(200), bed); piece(HOME, 2200, home(100)); piece(WORK, 16300 + jit(300), work(94), all(a, 6, SHORT)); piece(BED_, 24000, bed); }
    else {
        const tied = p.role === 'vendor' ? 88 : 68, eve = p.sTavern.length ? 60 : 0;
        piece(BED_, Math.max(0, 500 + jit(500)), bed);
        piece(HOME, 1700 + jit(500), home(100));
        piece(WORK, 6000 + jit(400), work(tied), all(a, (100 - tied) * 0.4, SHORT), all(p.sVisit, (100 - tied) * 0.6, SHORT));
        piece(NOON, 7400 + jit(300), all(a, 35, WHOLE), all(b, 25, WHOLE), all(p.sTavern, 30, WHOLE), home(10));
        piece(WORK, 10900 + jit(500), work(tied), all(b, (100 - tied) * 0.6, SHORT), all(p.sVisit, (100 - tied) * 0.4, SHORT));
        piece(EVENING, (p.late ? 15200 : 13000) + jit(500), all(p.sTavern, eve, WHOLE), all(a, 20, WHOLE), all(b, 20, WHOLE), home(p.late ? 0 : 12));
        if (!p.late) piece(HOME, 14300 + jit(400), home(100));
        piece(BED_, 24000, bed);
    }
    for (const d of out) if (!d.go.length) d.go = home(100);
    p.day = out.filter(d => d.from <= d.to);
}
