// Puts a drawing from design.js into the world: picks a flat site, clears it, places every block in an order where each one
// has something to hold on to, takes its scaffolding down, and compares the result with the drawing before saying "finished".
// Safe to call again: it only does what is still missing.
import pf from 'mineflayer-pathfinder';
import Vec3 from 'vec3';
import { expand, unreachable } from './design.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const DIR = { north: new Vec3(0, 0, -1), south: new Vec3(0, 0, 1), west: new Vec3(-1, 0, 0), east: new Vec3(1, 0, 0) };
const OPPOSITE = { north: 'south', south: 'north', east: 'west', west: 'east' };
const YAW = { north: 0, south: Math.PI, west: Math.PI / 2, east: -Math.PI / 2 };
const FACES = [new Vec3(0, -1, 0), ...Object.values(DIR), new Vec3(0, 1, 0)];
const SCAFFOLD = ['dirt', 'cobblestone', 'cobbled_deepslate', 'netherrack', 'andesite', 'diorite', 'granite'];
const AIR = /^(cave_|void_)?air$/; // anchored: "stairs" contains "air"
const LOOSE = /^(air|cave_air|void_air|water|lava|short_grass|tall_grass|grass|fern|large_fern|snow|dead_bush|leaf_litter|wildflowers|vine)$/;
const NATURAL = /^(dirt|grass_block|coarse_dirt|podzol|rooted_dirt|sand|red_sand|gravel|clay|stone|andesite|diorite|granite|snow_block|moss_block|mud|sandstone|terracotta|deepslate|tuff)$/;
const LAST = /torch|lantern|bed$|carpet|ladder|chest|barrel|furnace|smoker|crafting_table|pot|lectern|anvil|table|composter|grindstone|stonecutter/;
const isDoor = b => /door$/.test(b) && !/trapdoor$/.test(b);
const id = p => `${p.x},${p.y},${p.z}`;
const solid = b => !!b && b.boundingBox === 'block';

// planks, log, stairs... become the wood this bot has the most of
export function woodOf(bot) {
    const n = {};
    for (const i of bot.inventory.items()) {
        const m = i.name.match(/^(?:stripped_)?(oak|spruce|birch|jungle|acacia|dark_oak|mangrove|cherry|pale_oak)_(planks|log)$/);
        if (m) n[m[1]] = (n[m[1]] || 0) + i.count * (m[2] === 'log' ? 4 : 1);
    }
    return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] || 'oak';
}

const itemFor = block => block.replace('wall_torch', 'torch');

// the order a person builds in: floor, corner posts, walls, windows, furniture, next storey, then the roof row by row, doors last
function phaseOf(c, block, floors) {
    if (isDoor(block)) return 10000;
    if (c.ground) return 9000;
    if (c.roof) return 1000 + c.y * 2;
    if (c.deco) return 5000; // shutters, sills, flowers: once everything they lean on is up
    const storey = floors.filter(y => y <= c.y).length - 1;
    const step = c.y === floors[storey] ? 0 : LAST.test(block) ? 40 : /glass|pane|iron_bars/.test(block) ? 30 : /log$|fence$/.test(block) ? 10 : 20;
    return storey * 100 + step;
}

// the drawing as a list of world blocks, with every direction decided
export function layout(design, origin, wood) {
    return layoutCells(expand(design), origin, wood);
}

export function layoutCells({ cells, open, floors }, origin, wood) {
    const at = (c, d) => `${c.x + d.x},${c.y},${c.z + d.z}`;
    const isOpen = k => open.has(k) && !cells.has(k);
    const bedHeads = new Set(), beds = new Set(), out = [];
    // In how many pieces the floor is for someone walking, and whether a doorway or ladder is blocked. The drawing shows a bed
    // as one square, so its second half used to land in front of the front door.
    const way = k => (isOpen(k) && !bedHeads.has(k) && !beds.has(k)) || (cells.has(k) && (isDoor(cells.get(k).block) || cells.get(k).block === 'ladder'));
    const pieces = (y, shut) => {
        const free = [...open, ...cells.keys()].filter(k => k.split(',')[1] === String(y) && way(k) && !shut.includes(k)), todo = new Set(free);
        let n = 0;
        while (todo.size) { n++; const q = [todo.values().next().value]; todo.delete(q[0]); while (q.length) { const [x, , z] = q.pop().split(',').map(Number); for (const d of Object.values(DIR)) { const k = `${x + d.x},${y},${z + d.z}`; if (todo.delete(k)) q.push(k); } } }
        return n;
    };
    const entrance = k => { const [x, y, z] = k.split(',').map(Number); return Object.values(DIR).some(d => { const b = cells.get(`${x + d.x},${y},${z + d.z}`)?.block; return b && (isDoor(b) || b === 'ladder'); }); };
    for (const c of cells.values()) {
        let { block, facing } = c;
        if (['planks', 'log', 'stairs', 'slab', 'fence', 'door', 'trapdoor'].includes(block)) block = `${wood}_${block}`;
        if (isDoor(block)) {
            if (cells.has(`${c.x},${c.y - 1},${c.z}`) && isDoor(cells.get(`${c.x},${c.y - 1},${c.z}`).block)) continue; // top half comes with the bottom
            // a door sits across the way through it
            const along = f => !cells.has(at(c, DIR[f])) && !cells.has(at(c, DIR[OPPOSITE[f]]));
            if (!facing || !along(facing)) facing = ['north', 'east'].find(along) || facing || 'north';
        }
        if (/bed$/.test(block)) {
            const here = `${c.x},${c.y},${c.z}`, now = pieces(c.y, []), good = (foot, head) => isOpen(head) && !bedHeads.has(head) && !entrance(head) && pieces(c.y, [foot, head]) <= now;
            let foot = c, dir = [facing, ...Object.keys(DIR)].find(f => f && good(here, at(c, DIR[f])));
            if (!dir) { // it would be in the way here: the nearest place along a wall where it is not
                const spots = [];
                for (const k of open) {
                    const [x, y, z] = k.split(',').map(Number);
                    if (y !== c.y || !isOpen(k) || bedHeads.has(k) || entrance(k) || !cells.has(`${x},${y - 1},${z}`)) continue;
                    for (const f of Object.keys(DIR)) { const q = { x, y, z }, head = at(q, DIR[f]), [hx, , hz] = head.split(',').map(Number); if (cells.has(`${hx},${y - 1},${hz}`) && Object.values(DIR).some(d => cells.has(at(q, d))) && good(k, head)) spots.push({ q, f, far: Math.hypot(x - c.x, z - c.z) }); }
                }
                const best = spots.sort((a, b) => a.far - b.far)[0];
                if (!best) continue; // no room for a bed
                foot = best.q;
                dir = best.f;
            }
            beds.add(`${foot.x},${foot.y},${foot.z}`);
            bedHeads.add(at(foot, DIR[dir]));
            out.push({ pos: origin.offset(foot.x, foot.y, foot.z), block, facing: dir, phase: phaseOf(c, block, floors) });
            continue;
        }
        if (/^(ladder|wall_torch)$/.test(block)) {
            const wall = f => cells.has(at(c, DIR[OPPOSITE[f]])) && !LAST.test(cells.get(at(c, DIR[OPPOSITE[f]])).block);
            if (!facing || !wall(facing)) facing = Object.keys(DIR).find(wall);
            if (!facing) { if (block === 'ladder') continue; block = 'torch'; }
        }
        if (/furnace|smoker|chest$|barrel|lectern/.test(block) && !facing) facing = Object.keys(DIR).find(f => isOpen(at(c, DIR[f])));
        out.push({ pos: origin.offset(c.x, c.y, c.z), block, facing, half: c.half, axis: c.axis, phase: phaseOf(c, block, floors), ...(c.open ? { open: true } : {}) });
    }
    return out;
}

const named = (b, want) => !!b && (b.name === want.block || (want.block === 'torch' && b.name === 'wall_torch') || (want.block === 'bed' && /_bed$/.test(b.name)) || (want.block === 'dirt' && b.name === 'grass_block'));
// the right block the right way round: a roof of stairs that face anywhere is a heap
const matches = (b, want) => {
    if (!named(b, want)) return false;
    if (!/stairs$|slab$|^bed$|_bed$/.test(want.block) && !want.axis) return true;
    const p = b.getProperties();
    if (/bed$/.test(want.block)) return p.part === 'foot' && (!want.facing || p.facing === want.facing);
    if (want.axis) return !p.axis || p.axis === want.axis;
    if (/slab$/.test(want.block)) return p.type === 'double' || p.type === (want.half || 'bottom');
    return (!want.facing || p.facing === want.facing) && p.half === (want.half || 'bottom');
};

// Flattest free ground nearby. Never on top of something that was built, stored or flooded.
export function pickSite(bot, width, depth, reach = 28, most = Infinity) { // `most` = blocks of earth he is willing to move
    const me = bot.entity.position.floored(), heights = new Map();
    const ground = (x, z) => {
        const k = `${x},${z}`;
        if (heights.has(k)) return heights.get(k);
        let h = null;
        for (let y = me.y + 14; y > me.y - 18; y--) {
            const b = bot.blockAt(new Vec3(x, y, z));
            if (!b) break;
            if (LOOSE.test(b.name) ? /water|lava/.test(b.name) : !/leaves|_log$|bamboo|mushroom|flower|sapling|bush/.test(b.name) && (solid(b) || !AIR.test(b.name))) {
                h = NATURAL.test(b.name) ? y : null;
                break;
            }
        }
        heights.set(k, h);
        return h;
    };
    let best = null;
    for (let ox = me.x - reach; ox <= me.x + reach - width; ox += 2) for (let oz = me.z - reach; oz <= me.z + reach - depth; oz += 2) {
        const hs = [];
        let ok = true;
        for (let x = -1; x <= width && ok; x++) for (let z = -1; z <= depth && ok; z++) {
            const h = ground(ox + x, oz + z);
            if (h === null) ok = false; else hs.push(h);
        }
        if (!ok) continue;
        const y = [...hs].sort((a, b) => a - b)[hs.length >> 1];
        const work = hs.reduce((n, h) => n + (h > y ? (h - y) * 1.5 : y - h), 0);
        if (work > most) continue;
        const score = work + Math.hypot(ox + width / 2 - me.x, oz + depth / 2 - me.z) * 1.5;
        if (!best || score < best.score) best = { score, origin: new Vec3(ox, y, oz) };
    }
    return best?.origin || null;
}

const seen = new Map();
export function missingItems(bot, plan) {
    const have = {}, need = {};
    for (const i of bot.inventory.items()) have[i.name] = (have[i.name] || 0) + i.count;
    const beds = bot.inventory.items().filter(i => /_bed$/.test(i.name)).length;
    // from far away the building is out of sight, not gone: what stood there last time still counts
    const stands = w => { const b = bot.blockAt(w.pos); if (b) seen.set(id(w.pos), named(b, w)); return seen.get(id(w.pos)) === true; };
    for (const w of plan) if (!stands(w)) { const n = itemFor(w.block); need[n] = (need[n] || 0) + 1; }
    // the right block the wrong way round: a few spares will do, each one taken out serves for the next
    const turned = {};
    for (const w of plan) { const b = bot.blockAt(w.pos), n = itemFor(w.block); if (n !== 'bed' && named(b, w) && !matches(b, w) && (turned[n] = (turned[n] || 0) + 1) <= 12) need[n] = (need[n] || 0) + 1; }
    const out = {};
    for (const [n, c] of Object.entries(need)) { const short = c - (n === 'bed' ? beds : have[n] || 0); if (short > 0) out[n] = short; }
    return out;
}

// the next `n` blocks of a plan that do not stand yet, lowest work first: one load for a building that takes many
// has he looked at all of this site since he woke up? Then he knows what is missing without walking back to it
export const knows = plan => plan.every(w => seen.has(id(w.pos)));
export function nextPart(bot, plan, n) {
    const stands = w => { const b = bot.blockAt(w.pos); if (b) seen.set(id(w.pos), named(b, w)); return seen.get(id(w.pos)) === true; };
    return plan.filter(w => !stands(w)).sort((a, b) => a.phase - b.phase).slice(0, n);
}

const placedBy = new Map();

// -> { done, total, missing: {item: n}, stopped }
export async function buildDesign(bot, design, origin, { wood = woodOf(bot), log = () => {}, progress = () => {} } = {}) {
    const plan = layout(design, origin, wood);
    const wanted = new Map(plan.map(w => [id(w.pos), w]));
    const { width, depth, open, floors } = expand(design);
    // a roof overhead and not part of the porch
    const indoors = (x, y, z) => { const i = floors.indexOf(y - 1); return design.plans[i]?.[z]?.[x] === '_' && !porch(i, x, z); };
    const porch = unreachable(design, false).reached;
    const top = Math.max(...plan.map(w => w.pos.y));
    // the way up to every outside door: steps cut into a hill, or built down to lower ground
    const doorstep = [];
    for (const w of plan.filter(w => isDoor(w.block))) for (const f of Object.values(DIR)) {
        const inDesign = p => wanted.has(id(p)) || open.has(id(p.minus(origin)));
        if (inDesign(w.pos.plus(f)) || inDesign(w.pos.plus(f).offset(0, -1, 0))) continue;
        for (let k = 1; k <= 4; k++) for (let y = k - 1; y < k + 2; y++) { const p = w.pos.plus(f.scaled(k)).offset(0, y, 0); if (!inDesign(p)) doorstep.push(p); }
        for (let k = 1; k <= 4; k++) {
            const step = w.pos.plus(f.scaled(k)).offset(0, -k, 0);
            if (inDesign(step) || solid(bot.blockAt(step)) || solid(bot.blockAt(step.offset(0, 1, 0)))) break;
            for (const p of [step, step.offset(0, -1, 0)]) if (!solid(bot.blockAt(p)) && !wanted.has(id(p))) { const s = { pos: p, block: 'dirt', phase: 20000 + k }; plan.push(s); wanted.set(id(p), s); }
        }
    }
    const inHouse = p => p.x >= origin.x - 1 && p.x <= origin.x + width && p.z >= origin.z - 1 && p.z <= origin.z + depth && p.y >= origin.y && p.y <= top;
    // scaffolding = what the pathfinder put down to climb on. Guessing from the block type dug holes in hillsides
    const own = placedBy.get(id(origin)) || new Map(), track = (_, b) => { if (!wanted.has(id(b.position))) own.set(id(b.position), b.position.clone()); };
    placedBy.set(id(origin), own); // a build that is cancelled and resumed still cleans up after itself
    bot.on('blockPlaced', track);
    const scaffolding = () => [...own.values()].filter(p => SCAFFOLD.includes(bot.blockAt(p)?.name));

    const moves = () => {
        const m = new pf.Movements(bot);
        m.scafoldingBlocks = SCAFFOLD.map(n => bot.registry.itemsByName[n]?.id).filter(Boolean);
        m.canOpenDoors = true;
        m.allowParkour = false;
        m.exclusionAreasBreak = [b => { const w = wanted.get(id(b.position)); return (w && named(b, w)) || /chest|furnace|crafting_table|_bed$|barrel/.test(b.name) ? 100 : 0; }];
        m.exclusionAreasPlace = [b => (inHouse(b.position) ? 12 : 0)];
        return m;
    };
    let trip = ''; // why the last walk failed
    const go = async (goal, ms = 12000, how = moves()) => {
        bot.pathfinder.setMovements(how);
        let timer;
        const ok = await Promise.race([bot.pathfinder.goto(goal).then(() => true, err => { trip = err.message; return false; }), new Promise(r => { timer = setTimeout(() => { trip = 'too slow'; r(false); }, ms); })]);
        clearTimeout(timer);
        if (!ok) bot.pathfinder.setGoal(null);
        return ok;
    };
    const eye = () => bot.entity.position.offset(0, 1.62, 0);
    const reach = p => eye().distanceTo(p.offset(0.5, 0.5, 0.5)) <= 4.4;
    const standingIn = p => { const e = bot.entity.position; return Math.abs(e.x - p.x - 0.5) < 0.8 && Math.abs(e.z - p.z - 0.5) < 0.8 && p.y >= Math.floor(e.y) - 0.01 && p.y < e.y + 1.8; };
    // Work like a person: the next block is the one beside the last one, not whichever is nearest to the head. Around a
    // builder dozens of blocks are equally near, and picking among those made him spin around for every one of them.
    let last = null, turned = 0;
    const angles = p => { const d = p.minus(eye()); return { yaw: Math.atan2(-d.x, -d.z), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) }; };
    const around = a => Math.atan2(Math.sin(a), Math.cos(a)); // shortest way round
    const effort = p => {
        const mid = p.offset(0.5, 0.5, 0.5), far = eye().distanceTo(mid);
        return (last ? last.distanceTo(p) : far) + Math.abs(around(angles(mid).yaw - bot.entity.yaw)) * 0.9 + (far > 4.4 ? 2 + (far - 4.4) : 0);
    };
    const easiest = (list, cost) => { let best = null, low = Infinity; for (const w of list) { const c = cost(w); if (c < low) { low = c; best = w; } } return best; };
    // turn the head there with a soft start and stop; a longer turn takes longer
    const turnTo = async p => {
        const from = { yaw: bot.entity.yaw, pitch: bot.entity.pitch }, to = angles(p);
        const dy = around(to.yaw - from.yaw), dp = to.pitch - from.pitch, size = Math.hypot(dy, dp);
        turned += size;
        if (size < 0.05) return;
        const steps = Math.max(2, Math.round(Math.min(500, 70 + size * 170) / 50));
        for (let i = 1; i <= steps; i++) {
            const t = i / steps, ease = t * t * (3 - 2 * t);
            bot.look(from.yaw + dy * ease, from.pitch + dp * ease, true).catch(() => {});
            await sleep(50);
        }
    };
    const sendLook = (yaw, pitch) => (bot._client.writeNow || bot._client.write).call(bot._client, 'look', { yaw: 180 - yaw * 180 / Math.PI, pitch: -pitch * 180 / Math.PI, onGround: bot.entity.onGround, flags: { onGround: bot.entity.onGround, hasHorizontalCollision: false } });
    const trouble = text => log(`${text}, standing at ${bot.entity.position.floored()}`);
    const dig = async p => {
        const b = bot.blockAt(p);
        if (!b || LOOSE.test(b.name) && !/grass|fern|snow|bush|litter|flowers|vine/.test(b.name) || AIR.test(b.name)) return true;
        if (!reach(p) && !await go(new pf.goals.GoalNear(p.x, p.y, p.z, 3), 25000) && !reach(p)) { trouble(`no way to ${b.name} ${p}`); return false; }
        // a dig the server never answers would hold the bot here for good
        let timer;
        const ok = await Promise.race([(async () => { await bot.tool.equipForBlock(b); await turnTo(p.offset(0.5, 0.5, 0.5)); await bot.dig(bot.blockAt(p), 'ignore'); last = p; return true; })().catch(() => false), new Promise(r => { timer = setTimeout(() => r(false), 8000); })]);
        clearTimeout(timer);
        if (!ok) { bot.stopDigging(); trouble(`dig failed on ${b.name} ${p}`); }
        return ok;
    };
    const place = async w => {
        const held = () => bot.inventory.items().find(i => (w.block === 'bed' ? /_bed$/.test(i.name) : i.name === itemFor(w.block)));
        if (!held() && named(bot.blockAt(w.pos), w)) { // the only one is the one that stands here the wrong way round: take it up first
            if (!await dig(w.pos)) return 'blocked';
            for (let t = 0; t < 30 && !held(); t++) { if (t === 8) await go(new pf.goals.GoalNear(w.pos.x, w.pos.y, w.pos.z, 1)); await sleep(100); }
        }
        const item = held();
        if (!item) return 'no item';
        const now = bot.blockAt(w.pos);
        if (now && !LOOSE.test(now.name) && !await dig(w.pos)) return 'blocked';
        const above = isDoor(w.block) && bot.blockAt(w.pos.offset(0, 1, 0)); // a door needs room for its top half
        if (above && !LOOSE.test(above.name) && !isDoor(above.name) && !await dig(w.pos.offset(0, 1, 0))) return 'blocked';
        if (!reach(w.pos) || standingIn(w.pos)) {
            const near = new pf.goals.GoalNear(w.pos.x, w.pos.y, w.pos.z, 3);
            const clear = { heuristic: n => near.heuristic(n), isEnd: n => near.isEnd(n) && !(n.x === w.pos.x && n.z === w.pos.z && (n.y === w.pos.y || n.y + 1 === w.pos.y)), hasChanged: () => false, isValid: () => true };
            await go(Object.assign(Object.create(pf.goals.Goal.prototype), clear));
            if (!reach(w.pos) || standingIn(w.pos)) return 'out of reach';
        }
        let faces = FACES;
        if (/^(ladder|wall_torch)$/.test(w.block)) faces = [DIR[OPPOSITE[w.facing]]];
        else if (w.axis) faces = w.axis === 'x' ? [DIR.west, DIR.east] : [DIR.north, DIR.south];
        else if (/(_door|_bed|^bed|torch|carpet)$/.test(w.block)) faces = [FACES[0]];
        else if (w.half === 'top') faces = [FACES[5], ...FACES.slice(1, 5)];
        else if (/stairs$|slab$/.test(w.block)) faces = FACES.slice(0, 5);
        const side = faces.find(f => solid(bot.blockAt(w.pos.plus(f)))) || (w.axis && FACES.find(f => solid(bot.blockAt(w.pos.plus(f)))));
        if (!side) return 'nothing to hold it';
        if (bot.heldItem?.name !== item.name) await bot.equip(item, 'hand');
        await turnTo(w.pos.offset(0.5 + side.x * 0.5, 0.5 + side.y * 0.5, 0.5 + side.z * 0.5));
        let facing = null;
        if (w.facing && !/^(ladder|wall_torch)$/.test(w.block)) {
            // stairs, doors and beds face the way we look; chests and furnaces face us
            const look = /chest$|furnace$|smoker|barrel|lectern/.test(w.block) ? OPPOSITE[w.facing] : w.facing;
            facing = YAW[look];
        }
        try {
            bot.setControlState('sneak', true); // do not open the chest we are building against
            // the server turns a stair the way the player looks. Tell it that for this one block only, so the head stays on the work
            if (facing !== null) sendLook(facing, 0);
            const placing = bot._genericPlace(bot.blockAt(w.pos.plus(side)), side.scaled(-1), { swingArm: 'right', forceLook: 'ignore', half: side.y === 0 ? (w.half === 'top' ? 'top' : 'bottom') : undefined });
            if (facing !== null) sendLook(bot.entity.yaw, bot.entity.pitch);
            await placing;
        } catch { /* the check below decides */ } finally { bot.setControlState('sneak', false); }
        for (let t = 0; t < 8; t++) { if (matches(bot.blockAt(w.pos), w)) { last = w.pos; return 'ok'; } await sleep(50); }
        return 'refused';
    };

    const left = () => plan.filter(w => !matches(bot.blockAt(w.pos), w));
    const halted = () => bot.interrupt_code;
    try {
        if (!await go(new pf.goals.GoalNear(origin.x + width / 2, origin.y + 1, origin.z + depth / 2, Math.max(width, depth)), 60000)) log('Could not get close to the building site.');
        const t0 = Date.now();
        // clear trees, plants and bumps out of the way, top down
        const inWay = () => {
            const out = doorstep.filter(p => NATURAL.test(bot.blockAt(p)?.name || '') || /leaves|_log$/.test(bot.blockAt(p)?.name || ''));
            for (let y = top + 1; y > origin.y; y--) for (let x = -1; x <= width; x++) for (let z = -1; z <= depth; z++) {
                const p = new Vec3(origin.x + x, y, origin.z + z), b = bot.blockAt(p), w = wanted.get(id(p));
                if (!b || AIR.test(b.name) || /^(water|lava)$/.test(b.name) || (w && named(b, w)) || /chest|furnace|crafting_table|_bed$|_door$/.test(b.name)) continue;
                if (NATURAL.test(b.name) || /leaves|_log$|grass|fern|flower|bush|litter|sapling|snow|vine/.test(b.name)) out.push(p);
            }
            return out;
        };
        // from the top down and along from the last one, things in the open before things that are buried
        const clearing = new Set(inWay());
        const brush = clearing.size;
        while (clearing.size && !halted()) {
            if (clearing.size % 8 === 0) progress(brush - clearing.size, brush, 'clearing');
            const next = easiest(clearing, p => effort(p) - p.y * 0.6 + (FACES.some(f => !solid(bot.blockAt(p.plus(f)))) ? 0 : 4));
            clearing.delete(next);
            await dig(next);
        }
        // walls that the design no longer has (a doorway added later)
        const gone = [...open].map(k => origin.offset(...k.split(',').map(Number))).filter(p => /planks|_log$|_wood$|bricks?$|cobblestone|glass|fence|_wall$|terracotta|bookshelf|_stairs$|_slab$|polished|_door$/.test(bot.blockAt(p)?.name || ''));
        while (gone.length && !halted()) { const next = easiest(gone, p => effort(p) - p.y); gone.splice(gone.indexOf(next), 1); await dig(next); }
        log(`site cleared in ${Math.round((Date.now() - t0) / 1000)}s`);
        const rank = w => w.phase;
        let steps = 0;
        const failed = new Map(), spent = {}, slow = {};
        for (let pass = 0; pass < 6 && !halted(); pass++) {
            let placed = 0;
            const todo = new Set(left().sort((a, b) => rank(a) - rank(b)));
            while (todo.size && !halted()) {
                // one kind of work at a time, skipping blocks with nothing to hold on to yet
                const low = Math.min(...[...todo].map(rank));
                const ready = [...todo].filter(w => rank(w) <= low + 1 && FACES.some(f => solid(bot.blockAt(w.pos.plus(f)))));
                if (!ready.length) { for (const w of [...todo]) if (rank(w) <= low + 1) todo.delete(w); continue; }
                const held = bot.heldItem?.name;
                const w = easiest(ready, w => effort(w.pos) + w.pos.y * 0.5 + (itemFor(w.block) === held ? 0 : 0.6));
                todo.delete(w);
                const began = Date.now(), result = await place(w);
                if (++steps % 8 === 0) progress(plan.length - left().length, plan.length);
                spent[result] = (spent[result] || 0) + Date.now() - began;
                if (Date.now() - began > 4000) slow[`${result} y+${w.pos.y - origin.y}`] = (slow[`${result} y+${w.pos.y - origin.y}`] || 0) + 1;
                if (result === 'ok') { placed++; failed.delete(id(w.pos)); } else failed.set(id(w.pos), `${w.block}: ${result}`);
            }
            log(`pass ${pass + 1}: placed ${placed}, left ${left().length}; seconds by result ${JSON.stringify(Object.fromEntries(Object.entries(spent).map(([k, v]) => [k, Math.round(v / 1000)])))}; slow ones ${JSON.stringify(slow)}${failed.size ? `; failed ${[...failed].slice(0, 4).map(([k, v]) => `${v} at ${k}`).join(', ')}` : ''}`);
            if (!placed || !left().length) break;
        }
        // take the scaffolding down, highest first
        for (let round = 0; round < 3 && !halted(); round++) {
            const extra = scaffolding();
            if (!extra.length) break;
            while (extra.length && !halted()) {
                const next = easiest(extra, p => effort(p) - p.y); // high and close first
                extra.splice(extra.indexOf(next), 1);
                await dig(next);
            }
        }
        // tidy up around it: dirt pillars from climbing and the stumps of felled trees
        if (!left().length && !halted()) {
            const mess = new Set(), air = p => !solid(bot.blockAt(p)), M = 8;
            for (let x = -M; x < width + M; x++) for (let z = -M; z < depth + M; z++) {
                if (x >= -1 && z >= -1 && x <= width && z <= depth) continue;
                let ground = origin.y + 8;
                while (ground > origin.y - 6 && (air(new Vec3(origin.x + x, ground, origin.z + z)) || /leaves/.test(bot.blockAt(new Vec3(origin.x + x, ground, origin.z + z)).name))) ground--;
                const column = [];
                for (let y = ground; y > ground - 6; y--) { const q = new Vec3(origin.x + x, y, origin.z + z), b = bot.blockAt(q); if (!/^(dirt|cobblestone|cobbled_deepslate)$|_log$/.test(b?.name || '') || !Object.values(DIR).every(f => air(q.plus(f)))) break; column.push(q); }
                if (!column.length) continue;
                const under = bot.blockAt(column.at(-1).offset(0, -1, 0)), crown = bot.findBlocks({ matching: b => /leaves/.test(b.name), maxDistance: 4, count: 1, point: column[0] }).length;
                if (/_log$/.test(bot.blockAt(column[0]).name) && crown) continue; // a living tree
                if (under && /^(grass_block|dirt|stone|podzol|coarse_dirt|sand|gravel|air|cave_air|short_grass)$/.test(under.name)) for (const q of column) mess.add(q);
            }
            const n = mess.size;
            for (let t = Date.now(); mess.size && !halted() && Date.now() - t < 120000;) { const next = easiest(mess, p => effort(p) - p.y); mess.delete(next); await dig(next); }
            if (n) log(`tidied up ${n} blocks around it`);
        }
        log(`head turned ${Math.round(turned * 57.3 / Math.max(1, steps))} degrees per block on average, clearing included`);
        log(`scaffolding: ${own.size} placed, ${scaffolding().length} left`);
        // walk through it like the person who will live there: no digging, no climbing on dirt, only doors and ladders
        let rooms = null;
        if (!left().length && !halted()) {
            const squares = [...open].map(k => k.split(',').map(Number)).filter(([x, y, z]) => floors.some(h => y === h + 1) && !open.has(`${x},${y - 1},${z}`) && open.has(`${x},${y + 1},${z}`) && indoors(x, y, z));
            const stops = [];
            while (squares.length && stops.length < 8) { // spread out: each stop is the square furthest from the ones before
                const far = squares.reduce((a, b) => (Math.min(99, ...stops.map(s => Math.hypot(s[0] - b[0], (s[1] - b[1]) * 3, s[2] - b[2]))) > Math.min(99, ...stops.map(s => Math.hypot(s[0] - a[0], (s[1] - a[1]) * 3, s[2] - a[2]))) ? b : a));
                if (stops.length && Math.min(...stops.map(s => Math.hypot(s[0] - far[0], (s[1] - far[1]) * 3, s[2] - far[2]))) < 3) break;
                stops.push(far);
            }
            const patience = bot.pathfinder.thinkTimeout;
            bot.pathfinder.thinkTimeout = 20000; // a busy machine needs longer to find the way
            const walk = new pf.Movements(bot);
            Object.assign(walk, { canDig: false, canOpenDoors: true, allow1by1towers: false, scafoldingBlocks: [], allowParkour: false });
            const door = plan.find(w => isDoor(w.block) && doorstep.some(p => p.distanceTo(w.pos) === 1)), outside = door && doorstep.filter(p => p.distanceTo(door.pos) <= 3).at(-1);
            if (outside) await go(new pf.goals.GoalNear(outside.x, outside.y, outside.z, 1), 20000);
            rooms = { reached: 0, total: stops.length, missed: [] };
            for (const [x, y, z] of stops) {
                if (halted()) break;
                const p = origin.offset(x, y, z);
                if (await go(new pf.goals.GoalNear(p.x, p.y, p.z, 0), 15000, walk) || bot.entity.position.distanceTo(p.offset(0.5, 0, 0.5)) < 1.2) rooms.reached++;
                else rooms.missed.push(`${p} (${trip}, at ${bot.entity.position.floored()})`);
            }
            bot.pathfinder.thinkTimeout = patience;
            log(`walk-through: ${rooms.reached} of ${rooms.total} spots reached on foot${rooms.missed.length ? `, not ${rooms.missed.join(' ')}` : ''}`);
        }
        const why = {};
        for (const v of failed.values()) why[v] = (why[v] || 0) + 1;
        return { done: plan.length - left().length, total: plan.length, missing: missingItems(bot, plan), stopped: !!halted(), why, rooms };
    } finally {
        bot.off('blockPlaced', track);
        bot.pathfinder.setGoal(null);
        bot.clearControlStates();
    }
}
