// A wheat field by the water next to the base: laid out once, then looked after between two building projects. The bread
// goes into a chest at home, for whoever comes back hungry.
import pf from 'mineflayer-pathfinder';
import Vec3 from 'vec3';
import * as skills from '../library/skills.js';
import * as world from '../library/world.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const SOIL = /^(grass_block|dirt|coarse_dirt|podzol|farmland|rooted_dirt)$/, PLANTS = /^(air|cave_air|.*grass|.*fern|leaf_litter|snow|dandelion|poppy|.*tulip|cornflower|azure_bluet|oxeye_daisy|allium|wildflowers|rose_bush|peony|lilac|bush|wheat|.*_petals|firefly_bush)$/;
const count = (bot, item) => world.getInventoryCounts(bot)[item] || 0;

async function walk(bot, goal, ms = 20000, dig = false) {
    const m = new pf.Movements(bot);
    Object.assign(m, { canDig: dig, canOpenDoors: true, allow1by1towers: false, allowParkour: false, allowSprinting: false, scafoldingBlocks: [] });
    if (bot.registry.blocksByName.farmland) m.blocksToAvoid.delete(bot.registry.blocksByName.farmland.id);
    bot.pathfinder.setMovements(m);
    const ok = await Promise.race([bot.pathfinder.goto(goal).then(() => true, () => false), sleep(ms).then(() => false)]);
    if (!ok) bot.pathfinder.setGoal(null);
    return ok;
}

// The best rectangle of ground near the base where every square is close enough to water to stay wet
export function findField(bot, heart, taken, { reach = 40, sizes = [[9, 5], [5, 9], [7, 5], [5, 7], [6, 4], [4, 6], [5, 4], [4, 5]] } = {}) {
    const name = (x, y, z) => bot.blockAt(new Vec3(x, y, z))?.name;
    const water = bot.findBlocks({ matching: b => b.name === 'water', point: heart, maxDistance: reach + 5, count: 6000 }).filter(p => /air/.test(name(p.x, p.y + 1, p.z) || ''));
    const byLevel = new Map();
    for (const p of water) { if (!byLevel.has(p.y)) byLevel.set(p.y, new Set()); byLevel.get(p.y).add(`${p.x},${p.z}`); }
    let best = null;
    for (const [y, pool] of byLevel) {
        if (pool.size < 4 || Math.abs(y - heart.y) > 12) continue;
        // wet ground: within four squares of water, on its level
        const wet = new Set();
        for (const k of pool) { const [x, z] = k.split(',').map(Number); for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) wet.add(`${x + i},${z + j}`); }
        // what each square costs: 0 ready, 1 to fill, n to dig off, null impossible
        const work = new Map(), cost = (x, z) => {
            const k = `${x},${z}`;
            if (work.has(k)) return work.get(k);
            let c = null;
            if (wet.has(k) && !pool.has(k) && !taken(x, z)) {
                const b = name(x, y, z), over = [1, 2, 3].map(i => name(x, y + i, z));
                if (over.every(n => n && (PLANTS.test(n) || SOIL.test(n))) && !over[2].match(SOIL)) {
                    const hill = over.filter(n => SOIL.test(n)).length;
                    if (SOIL.test(b || '')) c = hill;
                    else if (/^(sand|gravel|clay)$/.test(b || '') && !hill) c = 2;
                    else if (PLANTS.test(b || '') && /^(grass_block|dirt|sand|stone|gravel)$/.test(name(x, y - 1, z) || '')) c = 1;
                }
            }
            work.set(k, c);
            return c;
        };
        for (const [w, d] of sizes) for (let x0 = heart.x - reach; x0 + w <= heart.x + reach; x0++) for (let z0 = heart.z - reach; z0 + d <= heart.z + reach; z0++) {
            if (!wet.has(`${x0},${z0}`) || !wet.has(`${x0 + w - 1},${z0 + d - 1}`)) continue;
            let sum = 0;
            for (let x = x0; x < x0 + w && sum !== null; x++) for (let z = z0; z < z0 + d; z++) { const c = cost(x, z); if (c === null) { sum = null; break; } sum += c; }
            if (sum === null || sum > w * d * 0.8) continue;
            const score = w * d - sum * 0.8 - Math.hypot(x0 + w / 2 - heart.x, z0 + d / 2 - heart.z) * 0.4;
            if (!best || score > best.score) best = { score, x0, z0, w, d, y };
        }
    }
    return best;
}

const cells = f => Array.from({ length: f.w * f.d }, (_, i) => new Vec3(f.x0 + i % f.w, f.y, f.z0 + Math.floor(i / f.w)));
const snake = f => cells(f).sort((a, b) => a.z - b.z || ((a.z - f.z0) % 2 ? b.x - a.x : a.x - b.x)); // up one row and down the next

async function collectSeeds(bot, want, heart, ms = 240000) {
    const end = Date.now() + ms, skip = new Set();
    while (count(bot, 'wheat_seeds') < want && Date.now() < end && !bot.interrupt_code) {
        const me = bot.entity.position, p = bot.findBlocks({ matching: b => /^(short_grass|tall_grass|fern|large_fern)$/.test(b.name), maxDistance: 40, count: 200 }).find(q => !skip.has(`${q}`) && q.distanceTo(heart) < 90);
        if (!p) return;
        if (me.distanceTo(p) > 3.5) await walk(bot, new pf.goals.GoalNear(p.x, p.y, p.z, 2), 9000);
        skip.add(`${p}`);
        try { if (bot.entity.position.distanceTo(p) < 5) { await bot.lookAt(p.offset(0.5, 0.3, 0.5)); await bot.dig(bot.blockAt(p), true); } } catch { /* next one */ }
        if (skip.size % 8 === 0) await skills.pickupNearbyItems(bot);
    }
    await skills.pickupNearbyItems(bot);
}

const craft = async (bot, item, n = 1) => { try { return await skills.craftRecipe(bot, item, n); } catch (e) { console.log(`farm, ${item}: ${e.message}`); return false; } };

async function use(bot, item, ground) {
    const held = bot.inventory.items().find(i => (item instanceof RegExp ? item.test(i.name) : i.name === item));
    if (!held) return false;
    if (bot.heldItem?.name !== held.name) await bot.equip(held, 'hand');
    await bot.lookAt(ground.offset(0.5, 1, 0.5));
    await bot.activateBlock(bot.blockAt(ground), new Vec3(0, 1, 0));
    await sleep(120);
    return true;
}

// One round over the field: level, till, cut what is ripe, sow what is bare. Returns what stands there afterwards
export async function tend(bot, f, heart) {
    const at = p => bot.blockAt(p), up = p => p.offset(0, 1, 0), stop = () => bot.interrupt_code;
    const mid = new Vec3(f.x0 + (f.w >> 1), f.y + 1, f.z0 + (f.d >> 1));
    if (bot.entity.position.distanceTo(mid) > 8 && !await walk(bot, new pf.goals.GoalNear(mid.x, mid.y, mid.z, 5), 40000, true) && bot.entity.position.distanceTo(mid) > 20) { console.log(`field: can not get there, ${Math.round(bot.entity.position.distanceTo(mid))} blocks short`); return null; }
    if (!bot.inventory.items().some(i => /_hoe$/.test(i.name))) await craft(bot, count(bot, 'cobblestone') >= 2 ? 'stone_hoe' : 'wooden_hoe');
    const ripe = () => cells(f).filter(p => at(up(p))?.name === 'wheat' && Number(at(up(p)).getProperties().age) === 7).length;
    const bare = cells(f).filter(p => at(up(p))?.name !== 'wheat').length, cut = ripe();
    if (bare && count(bot, 'wheat_seeds') < bare) await collectSeeds(bot, Math.min(bare, 24), heart);
    for (const p of snake(f)) {
        if (stop()) break;
        try {
            if (bot.entity.position.distanceTo(p) > 3.6) await walk(bot, new pf.goals.GoalNear(p.x, p.y + 1, p.z, 2), 12000);
            for (let y = 3; y > 0; y--) { const b = at(p.offset(0, y, 0)); if (b && SOIL.test(b.name)) { await bot.tool.equipForBlock(b); await bot.dig(b, true); } }
            let b = at(p);
            if (/^(sand|gravel|clay)$/.test(b.name)) { await bot.tool.equipForBlock(b); await bot.dig(b, true); b = at(p); }
            if (PLANTS.test(b.name)) { await skills.placeBlock(bot, 'dirt', p.x, p.y, p.z); b = at(p); }
            const over = at(up(p));
            if (over.name === 'wheat' && Number(over.getProperties().age) === 7 || over.name !== 'wheat' && !/air/.test(over.name)) await bot.dig(over, true);
            if (/^(grass_block|dirt)$/.test(b.name)) await use(bot, /_hoe$/, p);
            if (at(p)?.name === 'farmland' && /air/.test(at(up(p))?.name || '')) await use(bot, 'wheat_seeds', p);
        } catch (e) { console.log(`field ${p}: ${e.message}`); }
    }
    await skills.pickupNearbyItems(bot);
    const tilled = cells(f).filter(p => at(p)?.name === 'farmland').length, sown = cells(f).filter(p => at(up(p))?.name === 'wheat').length;
    console.log(`field: ${tilled} of ${f.w * f.d} squares tilled, ${sown} growing, ${cut - ripe()} cut`);
    return { tilled, sown, cut: cut - ripe() };
}

// A fence all around with a gate towards the base, and a torch on two corners
export async function fence(bot, f, heart, wood = 'oak') {
    const ring = [];
    for (let x = f.x0 - 1; x <= f.x0 + f.w; x++) for (let z = f.z0 - 1; z <= f.z0 + f.d; z++) if (x < f.x0 || z < f.z0 || x === f.x0 + f.w || z === f.z0 + f.d) ring.push([x, z]);
    // on top of whatever the ground does there; water is a fence of its own
    const spots = ring.map(([x, z]) => { for (let y = f.y + 3; y > f.y - 3; y--) { const b = bot.blockAt(new Vec3(x, y, z)); if (!b) return null; if (b.name === 'water' || /_fence/.test(b.name)) return null; if (b.boundingBox === 'block' && !/leaves/.test(b.name)) return new Vec3(x, y + 1, z); } return null; }).filter(Boolean);
    const corner = p => (p.x === f.x0 - 1 || p.x === f.x0 + f.w) && (p.z === f.z0 - 1 || p.z === f.z0 + f.d);
    const gate = spots.filter(p => !corner(p)).sort((a, b) => a.distanceTo(heart) - b.distanceTo(heart))[0], need = spots.length - 1;
    if (!gate) return 0;
    if (count(bot, `${wood}_fence`) < need) {
        const logs = Math.ceil(need / 3 * 5 / 4) + 3 - count(bot, `${wood}_log`);
        if (logs > 0) await Promise.race([skills.collectBlock(bot, `${wood}_log`, logs, null, true).catch(() => {}), sleep(150000)]);
        await craft(bot, `${wood}_fence`, Math.ceil((need - count(bot, `${wood}_fence`)) / 3));
    }
    if (!count(bot, `${wood}_fence_gate`)) await craft(bot, `${wood}_fence_gate`);
    let up = 0;
    // round the field in one go, not back and forth
    const mid = new Vec3(f.x0 + f.w / 2, f.y, f.z0 + f.d / 2);
    for (const p of spots.sort((a, b) => Math.atan2(a.z - mid.z, a.x - mid.x) - Math.atan2(b.z - mid.z, b.x - mid.x))) {
        if (bot.interrupt_code) break;
        const item = p.equals(gate) ? `${wood}_fence_gate` : `${wood}_fence`;
        if (!count(bot, item)) continue;
        if (bot.entity.position.distanceTo(p) > 3.6 || bot.entity.position.floored().equals(p)) await walk(bot, new pf.goals.GoalNear(Math.round(p.x + Math.sign(p.x - mid.x)), p.y, Math.round(p.z + Math.sign(p.z - mid.z)), 1), 12000);
        try { if (await skills.placeBlock(bot, item, p.x, p.y, p.z)) up++; } catch (e) { console.log(`fence ${p}: ${e.message}`); }
    }
    for (const p of spots.filter(corner).slice(0, 2)) if (count(bot, 'torch') && /_fence$/.test(bot.blockAt(p)?.name || '')) try { await skills.placeBlock(bot, 'torch', p.x, p.y + 1, p.z); } catch { /* dark then */ }
    console.log(`fence: ${up} of ${spots.length} posts`);
    return up;
}

// three wheat make a loaf; all but a few for the road go in the chest
export async function bake(bot) {
    const loaves = Math.floor(count(bot, 'wheat') / 3);
    if (loaves > 0) await craft(bot, 'bread', loaves);
    const spare = count(bot, 'bread') - 4;
    if (spare > 0 && await skills.putInChest(bot, 'bread', spare)) return spare;
    return 0;
}
