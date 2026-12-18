// Getting to the nether: obsidian from a lava pool, the portal itself, and walking through it.
import pf from 'mineflayer-pathfinder';
import Vec3 from 'vec3';
import * as world from './world.js';
import { goToGoal, GoalUnder, log, pickupNearbyItems } from './skills.js';
import { bestWeapon, eatToHeal, holeUp, leaveHot, leaveLava, wallIn } from '../survival.js';
import { dimension, fortressEmpty, lookAround, nearestFortress, recall, remember } from '../coach.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, z]) => new Vec3(x, 0, z));
const AROUND = [new Vec3(0, -1, 0), ...SIDES, new Vec3(0, 1, 0)];
const FILLER = /^(cobblestone|cobbled_deepslate|stone|deepslate|andesite|diorite|granite|tuff|netherrack|blackstone|basalt|dirt|.*_planks)$/;
const KEEP = /chest|barrel|furnace|_bed$|crafting_table|spawner|portal|bedrock|obsidian/;
const solid = b => b?.boundingBox === 'block';
const wet = b => b?.name === 'water' || b?.name === 'lava';
const count = (bot, n) => bot.inventory.items().filter(i => i.name === n).reduce((s, i) => s + i.count, 0);
const filler = bot => bot.inventory.items().filter(i => FILLER.test(i.name)).sort((a, b) => b.count - a.count)[0];

async function clear(bot, p) {
    const b = bot.blockAt(p);
    if (!b || b.boundingBox === 'empty' && !wet(b)) return true;
    if (wet(b)) return false;
    await bot.tool.equipForBlock(b);
    await bot.dig(b, true);
    return !solid(bot.blockAt(p));
}
async function put(bot, item, p) {
    if (bot.blockAt(p)?.name === item) return true;
    const held = bot.inventory.items().find(i => i.name === item);
    if (!held) return false;
    for (let t = 0; t < 3 && !bot.interrupt_code; t++) {
        const side = AROUND.find(s => { const b = bot.blockAt(p.plus(s)); return solid(b) && !KEEP.test(b.name.replace('obsidian', '')); });
        if (!side) return false;
        if (bot.heldItem?.name !== item) await bot.equip(held.type, 'hand');
        try { await Promise.race([bot.placeBlock(bot.blockAt(p.plus(side)), side.scaled(-1)), sleep(1500)]); } catch { /* looked at again below */ }
        if (bot.blockAt(p)?.name === item) return true;
        await sleep(200);
    }
    return false;
}

// A spot for the frame: four blocks of floor in a row, four high, and room for us to stand in front. Digging and filling cost extra.
function findSite(bot, reach = 10) {
    const me = bot.entity.position.floored(), at = p => bot.blockAt(p);
    let best = null;
    for (let dy = -4; dy <= 4; dy++) for (let dx = -reach; dx <= reach; dx++) for (let dz = -reach; dz <= reach; dz++) for (const alongX of [true, false]) for (const side of [1, -1]) {
        const o = me.offset(dx, dy - 1, dz), u = alongX ? new Vec3(1, 0, 0) : new Vec3(0, 0, 1), f = alongX ? new Vec3(0, 0, side) : new Vec3(side, 0, 0);
        const cell = (i, j, k = 0) => o.plus(u.scaled(i)).offset(0, j, 0).plus(f.scaled(k));
        let cost = Math.hypot(dx, dz) + Math.abs(dy) * 2;
        if (best && cost >= best.cost) continue;
        let ok = true;
        const dig = [], fill = [];
        for (let i = 0; i < 4 && ok; i++) {
            const floor = at(cell(i, 0));
            if (!floor || wet(floor) || KEEP.test(floor.name)) ok = false;
            else if (!solid(floor)) { if (!solid(at(cell(i, -1)))) ok = false; else fill.push(cell(i, 0)); }
        }
        const room = [];
        for (let i = 0; i < 4; i++) for (let j = 1; j <= 4; j++) room.push(cell(i, j));
        for (const i of [1, 2]) { for (const k of [1, 2]) { room.push(cell(i, 1, k), cell(i, 2, k)); } if (!solid(at(cell(i, 0, 1)))) ok = false; }
        for (const p of ok ? room : []) {
            const b = at(p);
            if (!b || wet(b) || KEEP.test(b.name) || AROUND.some(s => wet(at(p.plus(s))))) { ok = false; break; }
            if (solid(b)) dig.push(p);
        }
        if (!ok) continue;
        cost += dig.length * 1.5 + fill.length * 2;
        if (!best || cost < best.cost) best = { cost, cell, dig, fill };
    }
    return best;
}

export async function buildNetherPortal(bot) {
    /**
     * Build, light and enter a nether portal from 10 obsidian, flint and steel and a few blocks.
     * @param {MinecraftBot} bot
     * @returns {Promise<boolean>} true if the bot ended up in the nether
     **/
    if (dimension(bot) !== 'overworld') { log(bot, 'You are not in the overworld. To go back use !usePortal.'); return false; }
    if (world.getNearestBlock(bot, 'nether_portal', 48)) { log(bot, 'There already is a lit portal nearby.'); return await usePortal(bot); }
    if (!count(bot, 'flint_and_steel')) { log(bot, 'You need flint_and_steel (1 iron_ingot + 1 flint from gravel) to light it.'); return false; }
    let plan = recall(bot, 'frame'); // a frame we were interrupted on
    if (plan && bot.entity.position.distanceTo(new Vec3(plan.o.x, plan.o.y, plan.o.z)) > 40) plan = null;
    if (!plan && count(bot, 'obsidian') < 10) { log(bot, `You need 10 obsidian, you have ${count(bot, 'obsidian')}.`); return false; }
    let site;
    if (plan) {
        const o = new Vec3(plan.o.x, plan.o.y, plan.o.z), u = new Vec3(plan.u.x, 0, plan.u.z), f = new Vec3(plan.f.x, 0, plan.f.z);
        site = { dig: [], fill: [], cell: (i, j, k = 0) => o.plus(u.scaled(i)).offset(0, j, 0).plus(f.scaled(k)) };
        for (let i = 0; i < 4; i++) for (let j = 1; j <= 4; j++) if (solid(bot.blockAt(site.cell(i, j))) && bot.blockAt(site.cell(i, j)).name !== 'obsidian') site.dig.push(site.cell(i, j));
    } else site = findSite(bot);
    if (!site) { log(bot, 'No room for a portal here: go to flat open ground, away from water and lava, and try again.'); return false; }
    const { cell } = site, o = cell(0, 0);
    remember(bot, 'frame', { o, u: cell(1, 0).minus(o), f: cell(0, 0, 1).minus(o) });
    const stand = async () => { const s = cell(1, 1, 1); if (bot.entity.position.distanceTo(s.offset(0.5, 0, 0.5)) > 0.9) await goToGoal(bot, new pf.goals.GoalBlock(s.x, s.y, s.z)); };
    try { await stand(); } catch { await goToGoal(bot, new pf.goals.GoalNear(o.x, o.y + 1, o.z, 2)).catch(() => {}); }
    for (const p of site.dig) { if (bot.interrupt_code) return false; await clear(bot, p); }
    await stand();
    const fillName = () => filler(bot)?.name;
    for (const p of site.fill) await put(bot, fillName(), p);
    if (!fillName()) { log(bot, 'You need a few cobblestone or dirt as well, to build the frame with.'); return false; }
    // floor pieces, then the sides from the ground up, a helper block on one corner, then the top
    const frame = [cell(1, 0), cell(2, 0), cell(0, 1), cell(0, 2), cell(0, 3), cell(3, 1), cell(3, 2), cell(3, 3), cell(1, 4), cell(2, 4)];
    const missing = () => frame.filter(p => bot.blockAt(p)?.name !== 'obsidian');
    for (let round = 0; round < 3 && missing().length; round++) for (const p of missing()) {
        if (bot.interrupt_code) return false;
        await stand().catch(() => {});
        if (solid(bot.blockAt(p))) await clear(bot, p);
        if (p.y === cell(0, 4).y && !solid(bot.blockAt(cell(0, 4)))) await put(bot, fillName(), cell(0, 4));
        await put(bot, 'obsidian', p);
    }
    if (missing().length) { log(bot, `The frame still misses ${missing().length} obsidian at ${missing().map(p => `(${p.x}, ${p.y}, ${p.z})`).join(' ')}; you have ${count(bot, 'obsidian')}. Call !buildNetherPortal again to continue.`); return false; }
    for (const i of [1, 2]) for (const j of [1, 2, 3]) await clear(bot, cell(i, j));
    for (let t = 0; t < 4 && bot.blockAt(cell(1, 1))?.name !== 'nether_portal'; t++) {
        if (bot.interrupt_code) return false;
        await bot.equip(bot.inventory.items().find(i => i.name === 'flint_and_steel').type, 'hand');
        await bot.lookAt(cell(1 + t % 2, 0).offset(0.5, 1, 0.5), true);
        await bot.activateBlock(bot.blockAt(cell(1 + t % 2, 0)), new Vec3(0, 1, 0));
        await sleep(700);
    }
    const door = cell(1, 1);
    if (bot.blockAt(door)?.name !== 'nether_portal') { log(bot, 'The frame stands but would not light. Call !buildNetherPortal again.'); return false; }
    remember(bot, 'portal', { x: door.x, y: door.y, z: door.z });
    remember(bot, 'frame', null);
    log(bot, `Built and lit a nether portal at (${door.x}, ${door.y}, ${door.z}).`);
    return await usePortal(bot);
}

export async function usePortal(bot) {
    /**
     * Walk into the nearest or remembered nether portal and wait until the other side has loaded.
     * @param {MinecraftBot} bot
     * @returns {Promise<boolean>} true if the bot changed dimension
     **/
    const from = dimension(bot), key = from === 'the_nether' ? 'netherPortal' : 'portal', known = recall(bot, key);
    let block = world.getNearestBlock(bot, 'nether_portal', 64);
    if (!block && known) {
        await goToGoal(bot, new pf.goals.GoalNear(known.x, known.y, known.z, 8));
        block = world.getNearestBlock(bot, 'nether_portal', 24);
    }
    if (!block) { log(bot, known ? `The portal at (${known.x}, ${known.y}, ${known.z}) is not lit any more.` : 'You know of no lit nether portal. Build one with !buildNetherPortal.'); return false; }
    let p = block.position;
    while (bot.blockAt(p.offset(0, -1, 0))?.name === 'nether_portal') p = p.offset(0, -1, 0);
    remember(bot, key, { x: p.x, y: p.y, z: p.z });
    // The portal takes 4 seconds. Chores pulled solo_3 back out with 6 blaze rods in its bag, and it was told "nothing happened".
    // This close to it, leaving is the best defense too.
    const held = ['tidy_bags', 'item_collecting', 'loot_chests', 'cooking', 'foraging', 'hunting', 'gear_up', 'torch_placing', 'elbow_room', 'unstuck'];
    const near = () => bot.entity.position.distanceTo(p) < 7;
    if (near()) held.push('self_defense');
    held.forEach(m => bot.modes.pause(m));
    try {
        if (bot.blockAt(bot.entity.position)?.name === 'nether_portal') { // just arrived: it only works again after stepping out
            await goToGoal(bot, new pf.goals.GoalInvert(new pf.goals.GoalNear(p.x, p.y, p.z, 2))).catch(() => {});
            await sleep(600);
        }
        await goToGoal(bot, new pf.goals.GoalNear(p.x, p.y, p.z, 1)).catch(() => {});
        const start = Date.now();
        while (dimension(bot) === from && Date.now() - start < 20000 && !bot.interrupt_code) {
            const inside = bot.blockAt(bot.entity.position)?.name === 'nether_portal';
            if (near() && !held.includes('self_defense')) { held.push('self_defense'); bot.modes.pause('self_defense'); }
            if (!inside) await bot.lookAt(p.offset(0.5, 1, 0.5), true);
            bot.setControlState('forward', !inside);
            await sleep(100);
        }
    } finally { bot.clearControlStates(); held.forEach(m => bot.modes.unpause(m)); }
    if (dimension(bot) === from && bot.interrupt_code) { log(bot, 'Something interrupted you before the portal could take you: it needs 4 seconds standing inside. Use !usePortal again.'); return false; }
    if (dimension(bot) === from) { log(bot, 'Stood in the portal but nothing happened. Try !usePortal again.'); return false; }
    await sleep(1500);
    await bot.waitForChunksToLoad();
    const here = dimension(bot), other = world.getNearestBlock(bot, 'nether_portal', 16);
    if (other) remember(bot, here === 'the_nether' ? 'netherPortal' : 'portal', { x: other.position.x, y: other.position.y, z: other.position.z });
    log(bot, `You are in ${here} now, at ${bot.entity.position.floored()}. The portal here leads back.`);
    return true;
}

export async function makeObsidian(bot) {
    /**
     * Pour water over a lava pool so it turns into obsidian, then take the water back.
     * @param {MinecraftBot} bot
     * @returns {Promise<boolean>} true if there is new obsidian
     **/
    if (dimension(bot) === 'the_nether') { log(bot, 'Water does not work in the nether.'); return false; }
    const use = async (item, p) => { await bot.equip(bot.inventory.items().find(i => i.name === item).type, 'hand'); await bot.lookAt(p, true); await sleep(150); bot.activateItem(); await sleep(600); };
    if (!count(bot, 'water_bucket')) {
        if (!count(bot, 'bucket')) { log(bot, 'You need a bucket (3 iron_ingot).'); return false; }
        const water = world.getNearestBlocksWhere(bot, b => b.name === 'water' && b.metadata === 0, 64, 40).find(b => /air/.test(bot.blockAt(b.position.offset(0, 1, 0))?.name));
        if (!water) { log(bot, 'No water nearby to fill the bucket: find a lake or river first, then come back.'); return false; }
        const w = water.position;
        await goToGoal(bot, new pf.goals.GoalNear(w.x, w.y + 1, w.z, 2));
        await use('bucket', w.offset(0.5, 0.9, 0.5));
        if (!count(bot, 'water_bucket')) { log(bot, 'Could not fill the bucket here. Try from another side of the water.'); return false; }
    }
    const at = p => bot.blockAt(p), air = p => /air/.test(at(p)?.name), lava = p => at(p)?.name === 'lava' && at(p).metadata === 0;
    const pools = world.getNearestBlocksWhere(bot, b => b.name === 'lava' && b.metadata === 0, 64, 400).map(b => b.position).filter(p => air(p.offset(0, 1, 0)));
    let best = null;
    for (const l of pools) for (const s of SIDES) {
        const shore = l.plus(s), back = shore.plus(s); // lava, the block the water goes on, the block we stand on
        if (!solid(at(shore)) || !air(shore.offset(0, 1, 0)) || !solid(at(back)) || !air(back.offset(0, 1, 0)) || !air(back.offset(0, 2, 0))) continue;
        const size = pools.filter(q => q.y === l.y && Math.abs(q.x - l.x) + Math.abs(q.z - l.z) <= 6).length;
        const score = Math.min(size, 14) * 4 - bot.entity.position.distanceTo(back);
        if (!best || score > best.score) best = { shore, back, size, score, l };
    }
    if (!best) { log(bot, `No lava pool with a shore to stand on within 64 blocks${pools.length ? '' : ' (no open lava in sight)'}. Pools are common at y -54.`); return false; }
    const { shore, back } = best, near = () => world.getNearestBlocksWhere(bot, b => b.name === 'obsidian', 12, 60).length;
    await goToGoal(bot, new pf.goals.GoalBlock(back.x, back.y + 1, back.z));
    const before = near();
    bot.setControlState('sneak', true); // water and lava both push: never let them move us over an edge
    try {
        await use('water_bucket', shore.offset(0.5, 1, 0.5));
        await sleep(4500);
        for (let t = 0; t < 3 && !count(bot, 'water_bucket'); t++) await use('bucket', shore.offset(0.5, 1.3 - t * 0.3, 0.5));
    } finally { bot.setControlState('sneak', false); }
    await sleep(2500);
    const made = near() - before;
    log(bot, made > 0 ? `Turned lava into ${made} obsidian next to (${shore.x}, ${shore.y}, ${shore.z}). Mine it with !collectBlocks("obsidian", 10); there can be lava underneath.` : 'The water did not reach any lava here. Try another pool.');
    return made > 0;
}

// Mine obsidian without ending up in the lava that is nearly always under or beside it: never stand on the block, stay crouched,
// and with a water bucket flood the spot first, so what is underneath turns to stone or obsidian as it opens up.
// Two bots lost full iron and full diamond armor doing this the plain way.
export async function mineObsidian(bot, num = 1) {
    const at = p => bot.blockAt(p), hot = p => at(p)?.name === 'lava', open = p => /^(cave_)?air$|^water$/.test(at(p)?.name ?? '');
    if (!count(bot, 'diamond_pickaxe') && !count(bot, 'netherite_pickaxe')) { log(bot, "Don't have right tools to harvest obsidian: it needs a diamond_pickaxe."); return 0; }
    const start = count(bot, 'obsidian'), skip = new Set(), t0 = Date.now();
    const got = () => count(bot, 'obsidian') - start;
    let source = null, dry = 0;
    const use = async (item, p) => { await bot.equip(bot.inventory.items().find(i => i.name === item).type, 'hand'); await bot.lookAt(p, true); await sleep(150); bot.activateItem(); await sleep(600); };
    const fetchWater = async () => {
        if (!source) return;
        for (let t = 0; t < 4 && !count(bot, 'water_bucket') && count(bot, 'bucket'); t++) {
            if (bot.entity.position.distanceTo(source) > 3.5) await goToGoal(bot, new pf.goals.GoalNear(source.x, source.y, source.z, 2)).catch(() => {});
            await use('bucket', source.offset(0.5, 0.9 - t * 0.2, 0.5));
        }
        source = null;
    };
    try {
        while (got() < num && !bot.interrupt_code && Date.now() - t0 < 60000 + num * 25000 && skip.size < num + 12) {
            const me = bot.entity.position;
            let best = null;
            for (const b of world.getNearestBlocksWhere(bot, x => x.name === 'obsidian', 48, 120)) {
                const p = b.position;
                if (skip.has(`${p}`) || !open(p.offset(0, 1, 0)) || hot(p.offset(0, 2, 0))) continue;
                const risk = [new Vec3(0, -1, 0), ...SIDES].filter(v => hot(p.plus(v))).length;
                // ground beside it that is not itself the block, with room to stand
                const stand = [...SIDES, ...SIDES.map(v => v.scaled(2)), ...SIDES.map((v, i) => v.plus(SIDES[(i + 2) % 4]))].map(v => p.plus(v).offset(0, 1, 0))
                    .filter(q => solid(at(q.offset(0, -1, 0))) && at(q.offset(0, -1, 0)).name !== 'magma_block' && open(q) && open(q.offset(0, 1, 0)))
                    .map(q => ({ q, n: SIDES.filter(v => hot(q.plus(v)) || hot(q.plus(v).offset(0, -1, 0))).length })).sort((a, b) => a.n - b.n || a.q.distanceTo(me) - b.q.distanceTo(me))[0];
                if (!stand) continue;
                const score = risk * 8 + stand.n * 4 + p.distanceTo(me);
                if (!best || score < best.score) best = { p, risk, stand: stand.q, score };
            }
            if (!best) { break; }
            const { p, stand } = best;
            if (best.risk && !source && !count(bot, 'water_bucket')) { log(bot, `The obsidian left here has lava under or beside it, and it would burn together with you. Fill a bucket with water first (!makeObsidian does it and makes more), then mine again.`); break; }
            skip.add(`${p}`);
            try { await goToGoal(bot, new pf.goals.GoalBlock(stand.x, stand.y, stand.z)); } catch { continue; }
            if (bot.interrupt_code || bot.entity.position.distanceTo(stand.offset(0.5, 0, 0.5)) > 1.2) continue;
            bot.setControlState('sneak', true);
            if (best.risk && at(p.offset(0, 1, 0)).name !== 'water') {
                if (source) { await fetchWater(); bot.setControlState('sneak', false); skip.delete(`${p}`); if (++dry > num) break; continue; }
                await use('water_bucket', p.offset(0.5, 1, 0.5));
                await sleep(1200);
                source = world.getNearestBlocksWhere(bot, b => b.name === 'water' && b.metadata === 0, 5, 10).map(b => b.position).sort((a, b) => a.distanceTo(p) - b.distanceTo(p))[0] ?? null;
            }
            const pick = bot.inventory.items().find(i => /^(netherite|diamond)_pickaxe$/.test(i.name));
            if (!pick) break;
            await bot.equip(pick, 'hand');
            const before = count(bot, 'obsidian');
            try { await bot.dig(at(p), true); } catch { bot.setControlState('sneak', false); continue; }
            for (let t = 0; t < 12 && count(bot, 'obsidian') <= before; t++) await sleep(100);
            bot.setControlState('sneak', false);
            if (count(bot, 'obsidian') <= before && !bot.interrupt_code) await pickupNearbyItems(bot);
        }
        await fetchWater();
    } finally { bot.setControlState('sneak', false); }
    await leaveHot(bot);
    if (got()) log(bot, `Collected ${got()} obsidian.`);
    return got();
}

// Endermen are 2.9 tall and cannot come under a roof 2 high, but a sword reaches out. In the open they beat bots in full iron
// about half the time; from under a 3x3 roof they cannot land a hit.
export async function huntPearls(bot, want = 2) {
    /**
     * Kill endermen from under a small roof and collect their pearls.
     * @param {MinecraftBot} bot
     * @param {number} want, how many pearls to get this time
     * @returns {Promise<boolean>} true if it got any
     **/
    const start = count(bot, 'ender_pearl'), got = () => count(bot, 'ender_pearl') - start, t0 = Date.now();
    const weapon = bestWeapon(bot);
    if (!weapon || !/_sword$|_axe$/.test(weapon.name)) { log(bot, 'You need a sword for endermen: craft one first.'); return false; }
    const stock = () => bot.inventory.items().filter(i => FILLER.test(i.name)).reduce((n, i) => n + i.count, 0);
    const seen = new Set();
    const find = r => Object.values(bot.entities).filter(e => e.name === 'enderman' && !seen.has(e.id) && e.position.distanceTo(bot.entity.position) < r)
        .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0];
    let kills = 0, roof = null;
    // standing still under the roof is not being stuck, and the bag can wait: "unstuck" ended three hunts, and tidy_bags pulled solo_3 out from
    // under its roof with the enderman already angry. It died there, with 12 blaze powder on it.
    const HOLD = ['self_defense', 'unstuck', 'tidy_bags', 'item_collecting', 'loot_chests', 'gear_up', 'cooking', 'foraging', 'hunting', 'torch_placing', 'elbow_room', 'night_shelter', 'cowardice', 'gear_back'].filter(m => !bot.modes.exists || bot.modes.exists(m));
    for (const m of HOLD) bot.modes.pause(m);
    const at = p => bot.blockAt(p);
    const shelter = async () => { // centre under a 3x3 lid two blocks up, held by one corner post
        const c = bot.entity.position.floored();
        for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) {
            if (!solid(at(c.offset(x, -1, z))) && x === 0 && z === 0) return false;
            if (wet(at(c.offset(x, 0, z)))) return false;
            for (const y of [0, 1]) if (solid(at(c.offset(x, y, z))) && !KEEP.test(at(c.offset(x, y, z)).name)) await clear(bot, c.offset(x, y, z));
        }
        if (!solid(at(c.offset(1, -1, 1)))) { const b = filler(bot); if (b) await put(bot, b.name, c.offset(1, -1, 1)); }
        for (const [x, y, z] of [[1, 0, 1], [1, 1, 1], [1, 2, 1], [0, 2, 1], [1, 2, 0], [0, 2, 0], [-1, 2, 1], [-1, 2, 0], [1, 2, -1], [0, 2, -1], [-1, 2, -1]]) {
            if (bot.interrupt_code) return false;
            const p = c.offset(x, y, z), b = filler(bot);
            if (solid(at(p))) continue;
            if (!b || !await put(bot, b.name, p)) return false;
        }
        roof = c;
        return true;
    };
    try {
        while (got() < want && !bot.interrupt_code && Date.now() - t0 < 240000) {
            if (bot.health < 14) { await holeUp(bot); if (bot.health < 14) { log(bot, 'Too hurt to go on hunting endermen.'); break; } }
            const prey = find(80);
            if (!prey && !kills && dimension(bot) === 'overworld' && bot.entity.position.y < 55) { // 7 blaze rods in hand and it looked for endermen in a tunnel at y -50
                log(bot, `No enderman down here: you are underground (y ${Math.floor(bot.entity.position.y)}). They stand around on open ground at night: !goToSurface first, then !travel and !huntPearls.`); break;
            }
            if (!prey) { log(bot, kills ? 'No more endermen in sight.' : 'No enderman in sight. They stand around on open ground at night (and in the nether): !travel 60 blocks at night and try again.'); break; }
            if (!roof || bot.entity.position.distanceTo(roof.offset(0.5, 0, 0.5)) > 1.5 || prey.position.distanceTo(bot.entity.position) > 40) {
                if (stock() < 12) { log(bot, 'You need 12 spare blocks (cobblestone or dirt) for the roof you fight under.'); break; }
                roof = null;
                // not too close: walking up to one that looks back starts the fight in the open
                if (prey.position.distanceTo(bot.entity.position) > 24) await goToGoal(bot, new pf.goals.GoalNear(prey.position.x, prey.position.y, prey.position.z, 16)).catch(() => {});
                let up = false;
                for (let t = 0; t < 3 && !up && !bot.interrupt_code; t++) {
                    up = await shelter();
                    if (!up) await goToGoal(bot, new pf.goals.GoalInvert(new pf.goals.GoalNear(bot.entity.position.x, bot.entity.position.y, bot.entity.position.z, 4))).catch(() => {});
                }
                if (!up) { log(bot, 'Could not build a roof here: find flat open ground.'); break; }
            }
            const mid = roof.offset(0.5, 0, 0.5), begun = Date.now();
            let swing = 0, angry = 0, near = 0;
            await bot.equip(weapon.type, 'hand');
            while (bot.entities[prey.id] && !bot.interrupt_code && Date.now() - begun < 60000) {
                const me = bot.entity.position;
                if (Math.hypot(me.x - mid.x, me.z - mid.z) > 0.25) { await bot.lookAt(mid.offset(0, 1.6, 0), true); bot.setControlState('sneak', true); bot.setControlState('forward', true); await sleep(60); bot.setControlState('forward', false); }
                // anything that can get at us or is in reach
                const foe = Object.values(bot.entities).filter(e => e.type === 'hostile' || e.name === 'enderman')
                    .map(e => ({ e, d: Math.hypot(e.position.x - me.x, e.position.z - me.z), dy: Math.abs(e.position.y - me.y) })).filter(o => o.d < 3.2 && o.dy < 2.5).sort((a, b) => a.d - b.d)[0];
                if (foe) {
                    near = Date.now();
                    await bot.lookAt(foe.e.position.offset(0, Math.min(1.2, foe.e.height * 0.6), 0), true);
                    if (Date.now() - swing > 650) { if (bot.heldItem?.name !== weapon.name) await bot.equip(weapon.type, 'hand'); bot.attack(foe.e); swing = Date.now(); if (foe.e.id === prey.id) angry = Date.now(); }
                } else if (Date.now() - Math.max(angry, near) > 2500) {
                    // stare it in the eyes: that is what makes it come
                    await bot.lookAt(prey.position.offset(0, 2.55, 0), true);
                }
                if (bot.health < 9) break;
                await sleep(80);
            }
            bot.setControlState('sneak', false);
            const dead = !bot.entities[prey.id];
            if (dead) {
                kills++;
                await sleep(600);
                await pickupNearbyItems(bot);
                if (roof && !find(6)) await goToGoal(bot, new pf.goals.GoalBlock(roof.x, roof.y, roof.z)).catch(() => {});
            } else seen.add(prey.id); // cannot see us or cannot get here
        }
    } finally { bot.clearControlStates(); for (const m of HOLD) bot.modes.unpause(m); }
    log(bot, `Got ${got()} ender_pearl, you have ${count(bot, 'ender_pearl')}.`);
    return got() > 0;
}

// Blazes: shield up while they charge (they glow), sword when they are close, wall in to eat and heal when it goes badly.
// At a fortress with no spawner in sight: walk to the parts not seen yet. Returns 'cage', 'blazes', 'empty', or '' when cut short.
// Bots were told to "walk along it" and did not: solo_8 called !huntBlazes 153 times on the same few floors.
async function walkFortress(bot, f, until) {
    const brick = bot.registry.blocksByName.nether_bricks.id, at = p => bot.blockAt(p);
    while (!bot.interrupt_code && bot.health > 0 && Date.now() < until) {
        lookAround(bot);
        const book = recall(bot, 'fortress') ?? [], me = bot.entity.position, now = book.find(o => Math.hypot(o.x - f.x, o.z - f.z) < 150);
        if (now?.spawner) return 'cage';
        if (Object.values(bot.entities).some(e => e.name === 'blaze' && e.position.distanceTo(me) < 40)) return 'blazes';
        const walked = [...(now?.walked ?? []), [Math.round(me.x), Math.round(me.z)]], isNew = p => walked.every(([x, z]) => Math.hypot(p.x - x, p.z - z) > 36);
        const spot = bot.findBlocks({ matching: brick, maxDistance: 88, count: 6000 }).filter(p => isNew(p) && !solid(at(p.offset(0, 1, 0))) && !solid(at(p.offset(0, 2, 0))) && at(p.offset(0, 1, 0))?.name !== 'lava'
            && SIDES.filter(s => at(p.plus(s))?.type === brick).length >= 3).sort((a, b) => a.distanceTo(me) - b.distanceTo(me))[0];
        if (!spot) { fortressEmpty(bot, f); return 'empty'; }
        await goToGoal(bot, new pf.goals.GoalNear(spot.x, spot.y + 1, spot.z, 4)).catch(() => {});
        if (bot.interrupt_code) return '';
        // reached or not, do not pick it again
        remember(bot, 'fortress', (recall(bot, 'fortress') ?? []).map(o => Math.hypot(o.x - f.x, o.z - f.z) < 150 ? { ...o, walked: [...walked, [spot.x, spot.z]].slice(-60) } : o));
    }
    return '';
}

export async function findFortress(bot) {
    /**
     * Go to the nearest fortress this bot has seen, or look for one on ground it has not seen yet.
     * @param {MinecraftBot} bot
     * @returns {Promise<boolean>} true once it stands at a fortress
     **/
    if (dimension(bot) !== 'the_nether') { log(bot, 'Fortresses are in the nether: !usePortal first.'); return false; }
    if (!bot.inventory.items().some(i => i.name.endsWith('_pickaxe'))) { log(bot, 'You have no pickaxe, and by hand this takes hours: make one first (stone_pickaxe from 3 blackstone and 2 sticks; crimson_stem and warped_stem are logs).'); return false; }
    const t0 = Date.now(), from = bot.entity.position.clone(), me = () => bot.entity.position, flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
    let target = recall(bot, 'aim') ?? null, best = Infinity, stuck = 0, hops = 0; // crafting the next pickaxe cuts this short: go on the same way after
    const stepTo = (to, len) => { const d = flat(me(), to); return new GoalUnder(me().x + (to.x - me().x) * len / d, me().z + (to.z - me().z) * len / d, 5); };
    while (!bot.interrupt_code && bot.health > 0 && Date.now() - t0 < 230000) {
        lookAround(bot);
        const f = nearestFortress(bot);
        if (f) {
            const to = f.spawner ?? f;
            if (!f.spawner && flat(me(), f) < 150 && bot.findBlock({ matching: bot.registry.blocksByName.nether_bricks.id, maxDistance: 5 })) {
                const saw = await walkFortress(bot, f, t0 + 230000);
                if (saw === 'blazes') { log(bot, `Blazes near you at the fortress, at ${me().floored()}: !huntBlazes.`); return true; }
                if (saw === 'empty') log(bot, 'Walked through this fortress: no blaze spawner stands in it any more. Looking for the next one.');
                best = Infinity; stuck = 0;
                continue;
            }
            if (me().distanceTo(new Vec3(to.x, to.y, to.z)) < (f.spawner ? 24 : 6)) { log(bot, `You are at the fortress, at ${me().floored()}.${f.spawner ? ` A blaze spawner is at (${to.x}, ${to.y}, ${to.z}): !huntBlazes there.` : ' No blaze spawner seen yet: walk along it.'}`); return true; }
            const d = flat(me(), to);
            // up on the fortress there is no way down into the rock: solo_16 stood 74 blocks from a blaze cage. Every other try goes over the top
            const over = new pf.goals.GoalNearXZ(me().x + (to.x - me().x) * 24 / d, me().z + (to.z - me().z) * 24 / d, 5);
            const onTop = !!bot.findBlock({ matching: bot.registry.blocksByName.nether_bricks.id, maxDistance: 3 }); // already up there: along it first, the tunnel second
            const goal = d > 40 ? (stuck % 2 === (onTop ? 0 : 1) ? over : stepTo(to, 32)) : new pf.goals.GoalNear(to.x, to.y, to.z, f.spawner ? 12 : 3);
            await goToGoal(bot, goal).catch(() => {});
            if (flat(me(), to) < best - 6) { best = flat(me(), to); stuck = 0; }
            else if (++stuck >= 4) {
                remember(bot, 'fortress', recall(bot, 'fortress').map(o => o.x === f.x && o.z === f.z ? { ...o, misses: (o.misses || 0) % 4 + 1, missed: Date.now() } : o));
                log(bot, `Could not get closer than ${Math.round(best)} blocks to the fortress at (${to.x}, ${to.y}, ${to.z}) this time. Use !findFortress again.`);
                return false;
            }
            continue;
        }
        // the nearest spot with nothing seen around it; spots we failed to reach count as seen
        const seen = recall(bot, 'looked') ?? [], fresh = (x, z) => seen.every(([a, b]) => Math.hypot(a - x, b - z) > 110);
        if (!target || !fresh(target.x, target.z) || stuck >= 3) {
            if (target && stuck >= 3) remember(bot, 'looked', [...seen, [target.x, target.z]].slice(-300));
            const spots = [];
            for (let r = 120; r <= 600 && !spots.length; r += 60) for (let a = 0; a < 16; a++) {
                const x = Math.round(me().x + r * Math.cos(a * Math.PI / 8)), z = Math.round(me().z + r * Math.sin(a * Math.PI / 8));
                if (fresh(x, z) && !(target && stuck >= 3 && Math.hypot(x - target.x, z - target.z) < 60)) spots.push({ x, z });
            }
            // straight on rather than back: every turn costs ground that was seen already
            const back = seen.at(-4) ?? [from.x, from.z], vx = me().x - back[0], vz = me().z - back[1];
            target = spots.sort((a, b) => ((b.x - me().x) * vx + (b.z - me().z) * vz) - ((a.x - me().x) * vx + (a.z - me().z) * vz))[0] ?? null;
            if (!target) { log(bot, 'Everything around here has been looked at: !travel 300 blocks and use !findFortress again.'); return false; }
            remember(bot, 'aim', target);
            stuck = 0; best = Infinity;
        }
        const d = flat(me(), target), step = Math.min(32, d);
        await goToGoal(bot, stepTo(target, step)).catch(() => {});
        hops++;
        if (flat(me(), target) < best - 8) { best = flat(me(), target); stuck = 0; } else stuck++;
    }
    // a chore cut this short 42 blocks from a fortress it knew, it heard "no fortress yet" and walked off to search for one
    const known = nearestFortress(bot);
    if (known) { const to = known.spawner ?? known; log(bot, `On the way to the fortress at (${to.x}, ${to.y}, ${to.z}): ${Math.round(flat(me(), to))} blocks left, now at ${me().floored()}. Use !findFortress again to go on, nothing else gets you there.`); return false; }
    log(bot, `No fortress yet. Looked at new ground for ${Math.round((Date.now() - t0) / 1000)} seconds in ${hops} walks, ${Math.round(flat(me(), from))} blocks from where this began, now at ${me().floored()}. Use !findFortress again to go on from here.`);
    return false;
}

export async function huntBlazes(bot, want = 2) {
    /**
     * Find a nether fortress, fight blazes there and collect blaze rods.
     * @param {MinecraftBot} bot
     * @param {number} want, how many rods to get this time
     * @returns {Promise<boolean>} true if it got any
     **/
    if (dimension(bot) !== 'the_nether') { log(bot, 'Blazes live in nether fortresses: go through a nether portal first (!usePortal).'); return false; }
    const weapon = bestWeapon(bot);
    if (!weapon || !/_sword$|_axe$/.test(weapon.name)) { log(bot, 'You need a sword for blazes.'); return false; }
    const start = count(bot, 'blaze_rod'), got = () => count(bot, 'blaze_rod') - start, t0 = Date.now();
    const at = p => bot.blockAt(p), blazes = r => Object.values(bot.entities).filter(e => e.name === 'blaze' && e.position.distanceTo(bot.entity.position) < r)
        .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position));
    const shielded = () => bot.inventory.slots[45]?.name === 'shield';
    let up = false;
    const shield = on => { if (on === up || !shielded()) return; up = on; if (on) bot.activateItem(true); else bot.deactivateItem(); };
    const spare = bot.inventory.items().find(i => i.name === 'shield');
    if (!shielded() && spare) await bot.equip(spare, 'off-hand').catch(() => {});
    // ground ahead that will not drop us into the lava
    const footing = dir => { const n = bot.entity.position.plus(dir).floored(); for (let d = 1; d <= 3; d++) { const b = at(n.offset(0, -d, 0)); if (b?.name === 'lava') return false; if (solid(b)) return true; } return false; };
    const inSight = e => { const eye = bot.entity.position.offset(0, 1.62, 0), v = e.position.offset(0, 0.9, 0).minus(eye), n = Math.ceil(v.norm() * 3); for (let i = 1; i < n; i++) if (solid(at(eye.plus(v.scaled(i / n))))) return false; return true; };
    // a blaze glows for 3 s, shoots three times within a second, then rests for 5: the shield only has to be up, and turned to it, for that second
    const glow = new Map();
    const watch = () => {
        for (const b of blazes(48)) { const on = (Number(b.metadata?.[16]) & 1) === 1; if (!on) glow.delete(b.id); else if (!glow.has(b.id)) glow.set(b.id, Date.now()); }
        return blazes(40).map(b => ({ b, t: Date.now() - (glow.get(b.id) ?? Date.now()), d: b.position.distanceTo(bot.entity.position) }))
            .filter(o => o.t > 2500 && o.t < 4100 + o.d * 60 && inSight(o.b)).sort((a, b) => b.t - a.t)[0]?.b ?? null;
    };
    // Every reflex that takes the controls ends the hunt: "I'm on fire" did it after 14 seconds, beside the blazes, and solo_3 died there.
    // Burning is normal in this fight. The loop below does what matters itself: out of lava, behind walls when low, eat.
    const REFLEXES = ['self_preservation', 'self_defense', 'cowardice', 'unstuck', 'night_shelter', 'hunting', 'foraging', 'cooking', 'gear_up', 'tidy_bags', 'loot_chests', 'item_collecting', 'torch_placing', 'elbow_room', 'gear_back'];
    for (const m of REFLEXES) if (!bot.modes.exists || bot.modes.exists(m)) bot.modes.pause(m);
    const given = new Set(); // rods we could not get to
    let retreats = 0, quiet = Date.now(), why = '', guard = 0, rest = 0, spot = bot.entity.position.clone(), moved = Date.now();
    const rodNear = r => Object.values(bot.entities).find(e => e.name === 'item' && e.position.distanceTo(bot.entity.position) < r && e.getDroppedItem?.()?.name === 'blaze_rod');
    const leaveRoom = async () => { // through the wall with the fewest blazes behind it
        const c = bot.entity.position.offset(0, 0.2, 0).floored();
        if (!SIDES.every(s => solid(at(c.plus(s))))) return;
        const all = blazes(16), s = [...SIDES].filter(v => solid(at(c.plus(v).offset(0, -1, 0)))).sort((a, b) => all.filter(o => o.position.distanceTo(c.plus(a.scaled(3))) < 4).length - all.filter(o => o.position.distanceTo(c.plus(b.scaled(3))) < 4).length)[0];
        if (!s) return;
        for (const y of [1, 0]) { const b = at(c.plus(s).offset(0, y, 0)); if (solid(b)) { await bot.tool.equipForBlock(b); await bot.dig(b, true).catch(() => {}); } }
        await bot.equip(weapon.type, 'hand').catch(() => {});
    };
    try {
        while (got() < want && !bot.interrupt_code && Date.now() - t0 < 240000) {
            if ([0, 1].some(y => at(bot.entity.position.offset(0, y, 0))?.name === 'lava')) {
                shield(false); bot.clearControlStates();
                await leaveLava(bot);
                await bot.equip(weapon.type, 'hand').catch(() => {});
                if (bot.interrupt_code || bot.health <= 0) break;
            }
            const crowd = blazes(14).length, low = crowd > 2 ? 13 : 10;
            // Never break the spawner (v1.5.0 did, past four blazes): solo_3 and everyone after it were left with a fortress without rods.
            // Backing out of its range to heal was tried too: shot in the back, 4 rods in 4 minutes and down to 2 health.
            if (bot.health < low) {
                shield(false); bot.clearControlStates();
                const before = bot.health;
                await holeUp(bot, 100000, true);
                await leaveRoom();
                const food = bot.inventory.items().some(i => bot.registry.foodsByName[i.name] && !/rotten|spider|poison/.test(i.name));
                if (bot.health < 12 && bot.health <= before + 2 && !food || ++retreats > 14) { why = 'Too hurt to go on and not healing: you need food.'; break; }
                await bot.equip(weapon.type, 'hand').catch(() => {});
                continue;
            }
            // whatever is at our throat first: wither skeletons hit hard
            const me = bot.entity.position;
            const close = Object.values(bot.entities).filter(e => e.type === 'hostile' && e.name !== 'blaze' && !/piglin|ghast|strider/.test(e.name) && e.position.distanceTo(me) < 4 && inSight(e)).sort((a, b) => a.position.distanceTo(me) - b.position.distanceTo(me))[0];
            const prey = close ?? blazes(40).find(inSight) ?? null;
            if (!prey) {
                shield(false); bot.clearControlStates();
                const drop = Object.values(bot.entities).find(e => e.name === 'item' && !given.has(e.id) && e.position.distanceTo(me) < 16 && e.getDroppedItem?.()?.name === 'blaze_rod');
                if (drop) {
                    // a rod 8 to 12 blocks off was "near" here but out of reach for pickupNearbyItems: it did nothing, at once, and this loop span
                    // without a pause. solo_3 hung for six minutes a time inside its fortress, one rod short.
                    if (me.distanceTo(drop.position) > 4) {
                        const go = goToGoal(bot, new pf.goals.GoalNear(drop.position.x, drop.position.y, drop.position.z, 1)).catch(() => {}), since = Date.now();
                        while (await Promise.race([go.then(() => false), sleep(150).then(() => true)])) if (bot.interrupt_code || bot.health < low || Date.now() - since > 15000 || blazes(14).find(inSight)) { bot.pathfinder.setGoal(null); break; }
                        if (blazes(14).find(inSight)) continue;
                    }
                    await pickupNearbyItems(bot);
                    await sleep(200);
                    if (bot.entities[drop.id]) given.add(drop.id);
                    continue;
                }
                const other = blazes(64)[0], cage = world.getNearestBlock(bot, 'spawner', 64);
                const to = cage?.position ?? other?.position;
                if (to && me.distanceTo(to) > 6) {
                    const go = goToGoal(bot, new pf.goals.GoalNear(to.x, to.y, to.z, 5)).catch(() => {});
                    while (await Promise.race([go.then(() => false), sleep(250).then(() => true)])) if (bot.interrupt_code || bot.health < 10 || Date.now() - quiet > 120000 || blazes(14).find(inSight)) { bot.pathfinder.setGoal(null); break; }
                    if (Date.now() - quiet > 120000) { why = 'Could not get to the blazes from here.'; break; }
                    await sleep(250);
                    continue;
                }
                if (cage) { if (Date.now() - quiet > 60000) { why = 'No blaze came in a minute.'; break; } await sleep(400); continue; }
                if (other && me.distanceTo(other.position) > 3) { // the last ones, round a corner
                    const go = goToGoal(bot, new pf.goals.GoalNear(other.position.x, other.position.y, other.position.z, 3)).catch(() => {});
                    while (await Promise.race([go.then(() => false), sleep(250).then(() => true)])) if (bot.interrupt_code || bot.health < low || blazes(14).find(inSight)) { bot.pathfinder.setGoal(null); break; }
                    if (Date.now() - quiet < 40000) continue;
                }
                why = world.getNearestBlock(bot, 'nether_bricks', 100) ? 'No blaze and no blaze spawner in sight here: !findFortress walks through this fortress to look for one, or goes on to the next.' : 'No fortress in sight: !findFortress first.';
                break;
            }
            quiet = Date.now();
            // with a crowd there is always one about to shoot: behind the shield for one volley at most, then a second of swinging
            const gun = watch();
            if (gun && Date.now() > rest) {
                guard ||= Date.now();
                if (Date.now() - guard > 1500) { guard = 0; rest = Date.now() + 1500; continue; }
                bot.setControlState('forward', false); bot.setControlState('sprint', false); bot.setControlState('jump', false);
                await bot.lookAt(gun.position.offset(0, 0.9, 0), true);
                shield(true);
                await sleep(60);
                continue;
            }
            const aim = prey.position.offset(0, prey.height * 0.55, 0), eye = me.offset(0, 1.62, 0), d = eye.distanceTo(aim);
            await bot.lookAt(aim, true);
            if (d < 3.4) {
                bot.setControlState('forward', false); bot.setControlState('sprint', false);
                if (Date.now() - (prey.swung ?? 0) > 640) {
                    shield(false);
                    if (bot.heldItem?.name !== weapon.name) await bot.equip(weapon.type, 'hand');
                    bot.attack(prey); prey.swung = moved = Date.now();
                }
                else shield(prey.name !== 'blaze');
            } else {
                shield(prey.name !== 'blaze');
                const yaw = bot.entity.yaw, dir = new Vec3(-Math.sin(yaw) * 0.9, 0, -Math.cos(yaw) * 0.9), flat = Math.hypot(aim.x - me.x, aim.z - me.z);
                const go = flat > 1.5 && footing(dir);
                if (me.distanceTo(spot) > 0.8) { spot = me.clone(); moved = Date.now(); }
                else if (Date.now() - moved > 1800) { // pushing at a wall, or a drop ahead: it stood four minutes in the corner of its own room
                    bot.clearControlStates(); shield(false);
                    const walk = goToGoal(bot, new pf.goals.GoalNear(prey.position.x, prey.position.y, prey.position.z, 2)).catch(() => {}), since = Date.now();
                    while (await Promise.race([walk.then(() => false), sleep(150).then(() => true)])) if (bot.interrupt_code || bot.health < low || Date.now() - since > 5000 || blazes(3.2)[0]) { bot.pathfinder.setGoal(null); break; }
                    await bot.equip(weapon.type, 'hand').catch(() => {});
                    spot = bot.entity.position.clone(); moved = Date.now();
                    continue;
                }
                bot.setControlState('forward', go); bot.setControlState('sprint', go && !up);
                bot.setControlState('jump', go && solid(at(me.plus(dir).floored())) && !solid(at(me.plus(dir).floored().offset(0, 1, 0))));
            }
            await sleep(70);
        }
    } finally { shield(false); bot.clearControlStates(); for (const m of REFLEXES) if (!bot.modes.exists || bot.modes.exists(m)) bot.modes.unpause(m); }
    if (!bot.interrupt_code) await pickupNearbyItems(bot);
    log(bot, `${why} Got ${got()} blaze_rod, you have ${count(bot, 'blaze_rod')}.`.trim());
    return got() > 0;
}
