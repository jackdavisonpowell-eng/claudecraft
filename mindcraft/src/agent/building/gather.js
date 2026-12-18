// Get the materials for a building in survival: works out what to chop, dig, smelt and craft, in that order, and does it.
// The model only has to say !build. Counting planks for forty kinds of block is not a job for a language model.
import * as mc from '../../utils/mcdata.js';
import * as skills from '../library/skills.js';
import * as world from '../library/world.js';
import pf from 'mineflayer-pathfinder';
import { theirs } from '../claims.js';

const ORES = { glass: 'sand', stone: 'cobblestone', smooth_stone: 'stone', brick: 'clay_ball', iron_ingot: 'raw_iron', copper_ingot: 'raw_copper', terracotta: 'clay', deepslate: 'cobbled_deepslate', smooth_sandstone: 'sandstone', cracked_stone_bricks: 'stone_bricks' };
// item -> the block that gives it
const DIG = { cobblestone: 'stone', clay_ball: 'clay', coal: 'coal_ore', raw_iron: 'iron_ore', raw_copper: 'copper_ore', cobbled_deepslate: 'deepslate', dirt: 'dirt', sand: 'sand', red_sand: 'red_sand', gravel: 'gravel', andesite: 'andesite', diorite: 'diorite', granite: 'granite', calcite: 'calcite', tuff: 'tuff', pumpkin: 'pumpkin', melon: 'melon', moss_block: 'moss_block', mud: 'mud', sugar_cane: 'sugar_cane' };
const SHORE = /^(sand|gravel|clay|red_sand|dirt)$/;
const SEEP = [0, 1].flatMap(y => [[0, y, 0], [1, y, 0], [-1, y, 0], [0, y, 1], [0, y, -1], [2, y, 0], [-2, y, 0], [0, y, 2], [0, y, -2]]).concat([[0, 2, 0]]);
const blockFor = item => DIG[item] || (/_log$/.test(item) ? item : null);

// What it takes to get `need` (item -> count) from what is in the bag: { dig: {item: n}, steps: [{ how, item, n, from }], unknown: [] }
export function workOut(need, have, wood) {
    const SMELT = { ...ORES, charcoal: `${wood}_log` };
    const stock = { ...have }, dig = {}, steps = [], unknown = {};
    const possible = (item, seen = []) => blockFor(item) || stock[item] > 0 || SMELT[item] && possible(SMELT[item], seen) || /_wool$/.test(item) || !seen.includes(item) && seen.length < 6 && (mc.getItemCraftingRecipes(item) || []).some(([parts]) => Object.keys(parts).every(p => possible(p, [...seen, item])));
    const add = (how, item, n, from) => { const s = steps.find(q => q.how === how && q.item === item); if (s) s.n += n; else steps.push({ how, item, n, from }); };
    const get = (item, n, deep = 0) => {
        const own = Math.min(stock[item] || 0, n);
        stock[item] = (stock[item] || 0) - own;
        n -= own;
        if (n <= 0) return;
        if (blockFor(item)) { dig[item] = (dig[item] || 0) + n; return; }
        if (SMELT[item]) { get(SMELT[item], n, deep + 1); add('smelt', item, n, SMELT[item]); return; }
        if (/_wool$/.test(item)) { dig.wool = (dig.wool || 0) + n; return; }
        // of all ways to make it: the one that can be done, with the wood at hand
        const ways = (mc.getItemCraftingRecipes(item) || []).filter(([parts]) => deep < 8 && Object.keys(parts).every(p => possible(p, [item])));
        const points = ([parts]) => Object.keys(parts).reduce((s, p) => s + (p.startsWith(`${wood}_`) ? 3 : 0) + (stock[p] >= parts[p] ? 2 : 0) - (/stripped|_wood$|block$/.test(p) ? 4 : 0) - (/bamboo|crimson|warped/.test(p) ? 3 : 0) - (p === 'coal' && !(stock.coal >= parts[p]) ? 5 : 0), 0);
        const way = ways.sort((a, b) => points(b) - points(a))[0];
        if (!way) { unknown[item] = (unknown[item] || 0) + n; return; }
        const [parts, { craftedCount = 1 }] = way, times = Math.ceil(n / craftedCount);
        for (const [p, c] of Object.entries(parts)) get(p, c * times, deep + 1);
        add('craft', item, times);
        stock[item] = (stock[item] || 0) + times * craftedCount - n;
    };
    for (const [item, n] of Object.entries(need)) get(item, n);
    const heat = steps.filter(s => s.how === 'smelt').reduce((s, q) => s + q.n, 0), coal = (stock.coal || 0) + (stock.charcoal || 0);
    if (heat > coal * 8) { // charcoal first: it lasts six times as long as the log it came from
        const k = Math.ceil(heat / 8) - coal, logs = k + Math.ceil(k / 1.5) + 1;
        // any log will do, and what is in the bag counts: he went looking for 8 oak logs with 23 on him
        const from = [`${wood}_log`, ...Object.keys(stock).filter(i => /_log$/.test(i) && !/stripped/.test(i))].find(i => (stock[i] || 0) >= logs) || `${wood}_log`;
        const short = logs - (stock[from] || 0);
        if (short > 0) dig[from] = (dig[from] || 0) + short;
        steps.unshift({ how: 'smelt', item: 'charcoal', n: k, from });
    }
    return { dig, steps, unknown };
}

// No single step may hold the bot for ever: past its time it is told to stop, the way any other command would stop it
async function limited(bot, ms, step) {
    let over = false;
    const timer = setTimeout(() => { if (!bot.interrupt_code) { over = true; bot.interrupt_code = true; } bot.pathfinder.setGoal(null); bot.stopDigging(); }, ms);
    const work = step().catch(err => { console.log(`gathering: ${err.message}`); return false; });
    const ok = await Promise.race([work, new Promise(r => setTimeout(() => r(false), ms + 8000))]);
    clearTimeout(timer);
    if (over) { bot.interrupt_code = false; console.log(`gave up on a step after ${Math.round(ms / 1000)} s`); }
    return ok;
}

// Walk on across open country in one direction, so every leg shows new ground (moving "away" mostly led back and forth)
async function walkOn(bot, far = 56) {
    if (bot.heading === undefined) bot.heading = Math.random() * Math.PI * 2;
    const from = bot.entity.position.clone();
    for (let t = 0; t < 4 && !bot.interrupt_code; t++) {
        const x = from.x + Math.cos(bot.heading) * far, z = from.z + Math.sin(bot.heading) * far;
        let lake = 0;
        for (let d = 16; d <= far; d += 8) { const p = from.offset(Math.cos(bot.heading) * d, 0, Math.sin(bot.heading) * d); for (let y = 90; y > 50; y--) { const b = bot.blockAt(p.offset(0, y - p.y, 0)); if (!b || b.name === 'air' || /leaves|log$/.test(b.name)) continue; if (b.name === 'water') lake++; break; } }
        if (lake < 3) {
            bot.pathfinder.setMovements(new pf.Movements(bot));
            await limited(bot, 40000, () => skills.goToGoal(bot, new pf.goals.GoalNearXZ(x, z, 6)));
            if (bot.entity.position.distanceTo(from) > far / 3) return true;
        }
        bot.heading += 1.3 + Math.random() * 0.6;
    }
    return false;
}

// at least ten solid blocks in the column over his head: a cave or a mine, not the inside of a house
export function buried(bot) {
    let n = 0;
    for (let y = 2; y < 90 && n < 10; y++) if (bot.blockAt(bot.entity.position.offset(0, y, 0))?.boundingBox === 'block') n++;
    return n >= 10;
}

// Fetch everything in `need`. `keep` = boxes [{min, max}] of buildings that are not a quarry.
export async function supply(bot, need, { wood = 'oak', keep = [], say = () => {}, noHunt = false } = {}) {
    const gone = bot.notFound ??= new Set(); // looked for far and wide already: not again for every window
    const halted = () => bot.interrupt_code, bag = () => world.getInventoryCounts(bot);
    const inside = p => keep.some(({ min, max }) => p.x >= min.x - 1 && p.x <= max.x + 1 && p.y >= min.y - 1 && p.y <= max.y + 1 && p.z >= min.z - 1 && p.z <= max.z + 1);
    // on the bottom of a lake it only looks close: digging there goes slowly and the current carries him off
    // two blocks of room: the sand next to the last dry one held the lake back, and the water came down the hole after him
    const wet = p => SHORE.test(bot.blockAt(p)?.name || '') && SEEP.some(([x, y, z]) => /water|kelp|seagrass/.test(bot.blockAt(p.offset(x, y, z))?.name || ''));
    const bad = p => (bot.avoid || []).some(q => q.distanceTo(p) < 20); // where the monsters kept coming
    async function fetch(item, n) {
        const block = item === 'wool' ? null : blockFor(item), goal = (bag()[item] || 0) + n;
        const woolly = () => Object.entries(bag()).filter(([k]) => /_wool$/.test(k)).reduce((s, [, c]) => s + c, 0), had = woolly(); // n more than he has, not n in all
        let dry = 0, back = false;
        if (gone.has(item)) return false;
        // nobody waits with a roof over his head until a sheep turns up: the bed can come later
        if (item === 'wool' && noHunt && !world.getNearbyEntities(bot, 80).some(e => e.name === 'sheep')) { say('No sheep around. The bed can wait, walls first.'); return false; }
        let gained = Date.now(), stood = null;
        const rare = /^(sand|clay_ball|andesite|granite|diorite)$/.test(item);
        const until = Date.now() + (/^(sand|wool|clay_ball)$/.test(item) ? 5 : 20) * 60000; // nice to have, not worth the whole day
        for (let t = 0; t < 60 && (bag()[item] || 0) < goal && !halted(); t++) {
            // trees are seen and reached from above: he looked for oak from a cave, with 244 oak logs standing around his base
            if (/_log$/.test(block || '') && buried(bot) && !making) { await freshPick(); await limited(bot, 120000, () => skills.goToSurface(bot)); }
            if (noHunt && rare && Date.now() - gained > 90000) { gone.add(item); say(`Enough time spent on ${item.replace('_ball', '')}, something else will do.`); break; }
            if (/_ore$|^stone$|deepslate|andesite|diorite|granite/.test(block || '')) await freshPick();
            const before = bag()[item] || 0;
            if (item === 'wool') { 
                const sheep = world.getNearbyEntities(bot, 80).find(e => e.name === 'sheep');
                if (sheep) { if (bot.entity.position.distanceTo(sheep.position) > 16) await limited(bot, 45000, () => skills.goToPosition(bot, sheep.position.x, sheep.position.y, sheep.position.z, 8)); if (await limited(bot, 30000, () => skills.attackNearest(bot, 'sheep', true))) { dry = 0; await skills.pickupNearbyItems(bot); } }
                if (woolly() >= had + n) return true; }
            else {
                const own = keep.length || bot.avoid || SHORE.test(block) ? bot.findBlocks({ matching: b => b.name === block, maxDistance: 64, count: 1500 }).filter(p => inside(p) || wet(p) || bad(p)) : [];
                await limited(bot, 60000 + 8000 * Math.min(16, goal - before), () => skills.collectBlock(bot, block, Math.min(16, goal - before), own, true)); // this wood and no other: he filled his bag with birch for an oak house
            }
            if ((bag()[item] || 0) > before) { dry = 0; gained = Date.now(); if (/_log$/.test(item)) (bot.groves ??= {})[item] = bot.entity.position.clone(); continue; }
            if (item === 'wool' && Object.entries(bag()).some(([k]) => /_wool$/.test(k)) && dry === 0 && world.getNearbyEntities(bot, 80).some(e => e.name === 'sheep')) continue;
            if (item === 'wool' && noHunt && dry) return false;
            if (noHunt && dry && /^(sand|clay_ball|andesite|granite|diorite)$/.test(item)) { gone.add(item); break; } // there is something else that will do
            if (++dry > 6 || Date.now() > until) { gone.add(item); break; }
            if (halted()) break;
            // seven minutes in a flooded hole of his own making, every way out found and none of them swum
            if (stood && bot.entity.position.distanceTo(stood) < 2) { console.log(`stuck at ${stood.floored()} while gathering, up and out`); await limited(bot, 60000, () => skills.goToSurface(bot)); }
            stood = bot.entity.position.clone();
            // the nearest forty oak logs were the walls of his own houses, so he saw no tree and walked off anywhere, with a forest in sight
            const far = block && bot.findBlocks({ matching: b => b.name === block, maxDistance: 160, count: SHORE.test(block) || /_log$/.test(block) ? 3000 : 40 }).find(p => !inside(p) && !wet(p) && !bad(p) && Math.abs(p.y - bot.entity.position.y) < 40 && !theirs(bot, bot.blockAt(p), true));
            const grove = bot.groves?.[item];
            if (far && bot.entity.position.distanceTo(far) > 24) { say(`I see ${block} over there.`); await limited(bot, 60000, () => skills.goToPosition(bot, far.x, far.y, far.z, 4)); }
            else if (grove && !back && bot.entity.position.distanceTo(grove) > 48) { back = true; say(`Back to where the ${block} stood.`); await limited(bot, 90000, () => skills.goToPosition(bot, grove.x, grove.y, grove.z, 6)); }
            else { if (dry === 1) say(`No ${block || 'sheep'} here, looking further on.`); await walkOn(bot); }
        }
        return (bag()[item] || 0) >= goal;
    }
    // the only pickaxe broke at the bottom of the mine, and every ore after that was "wrong tool"
    let making = false;
    async function freshPick() {
        if (making || has(/(stone|iron|diamond|netherite)_pickaxe$/)) return;
        making = true;
        try {
            if (!has(/_pickaxe$/) && (bag().cobblestone || 0) < 3) await run({ wooden_pickaxe: 1 }, '', atHand());
            if (!halted()) await run({ stone_pickaxe: 1 }, '', atHand());
        } finally { making = false; }
    }
    // a tool is as good in any wood: he left for one oak log with 46 birch logs on him
    const atHand = () => Object.entries(bag()).filter(([i, n]) => n > 4 && /_(log|planks)$/.test(i) && !/stripped/.test(i)).sort((a, b) => b[1] - a[1])[0]?.[0].replace(/_(log|planks)$/, '') || wood;
    async function run(list, what, kind = wood) {
        const plan = workOut(list, bag(), kind);
        if (what && Object.keys(plan.dig).length) say(`${what}: ${Object.entries(plan.dig).map(([i, n]) => `${n} ${i}`).join(', ')}.`);
        const order = Object.entries(plan.dig).sort(([a, m], [b, n]) => /_log$/.test(b) - /_log$/.test(a) || n - m); // wood first, then whatever it takes most of
        for (const [item, n] of order) if (!halted()) await fetch(item, n);
        for (const s of plan.steps) {
            if (halted()) return plan;
            if (s.how === 'craft') {
                // on a slow server the bag is a moment behind, and a craft fails with everything in hand
                const made = () => bag()[s.item] || 0, before = made(), per = mc.getItemCraftingRecipes(s.item)?.[0]?.[1]?.craftedCount || 1;
                for (let t = 0; t < 4 && made() < before + s.n * per && !halted(); t++) {
                    try { await skills.craftRecipe(bot, s.item, s.n - Math.floor((made() - before) / per)); } catch (err) { console.log(`crafting ${s.item}: ${err.message}`); }
                    await new Promise(r => setTimeout(r, 700));
                }
            }
            else {
                if (!world.getNearestBlock(bot, 'furnace', 16) && !bag().furnace) await run({ furnace: 1 });
                for (let left = Math.min(s.n, bag()[s.from] || 0); left > 0 && !halted(); left -= 64) await limited(bot, 60000 + Math.min(64, left) * 12000, () => skills.smeltItem(bot, s.from, Math.min(64, left)));
            }
        }
        return { ...plan, gone: [...gone] };
    }
    // tools first, or everything after takes five times as long
    const has = re => bot.inventory.items().some(i => re.test(i.name));
    if (!world.getNearestBlock(bot, 'crafting_table', 16) && !has(/^crafting_table$/)) await run({ crafting_table: 1 }, 'First a table', atHand());
    if (!has(/_pickaxe$/) && !halted()) await run({ wooden_pickaxe: 1 }, 'Then a pickaxe', atHand());
    const tools = {};
    if (!has(/(stone|iron|diamond|netherite)_pickaxe$/)) tools.stone_pickaxe = 1;
    if (!has(/_axe$/)) tools.stone_axe = 1;
    if (!has(/_shovel$/)) tools.stone_shovel = 1;
    if (!has(/(stone|iron|diamond|netherite)_sword$/)) tools.stone_sword = 1; // creepers got 5 of 18 bots without one and 0 of 18 with one
    if (Object.keys(tools).length && !halted()) await run(tools, 'Better tools', atHand());
    return await run(need, 'For the building I still need');
}

// the kind of wood there is most of within a walk, besides the one that ran out
export function otherWood(bot, gone) {
    const woods = {};
    for (const p of bot.findBlocks({ matching: b => /^(oak|birch|spruce|jungle|acacia|dark_oak|cherry|mangrove|pale_oak)_log$/.test(b.name) && b.name !== `${gone}_log`, maxDistance: 160, count: 600 })) { const w = bot.blockAt(p).name.replace('_log', ''); woods[w] = (woods[w] || 0) + 1; }
    const [wood, n] = Object.entries(woods).sort((a, b) => b[1] - a[1])[0] || [];
    return n >= 40 ? wood : null;
}

// the same drawing in another wood ("oak" is also the end of "dark_oak")
export const rewood = (design, from, to) => JSON.parse(JSON.stringify(design).replace(new RegExp(`(?<![a-z_])(stripped_)?${from}_(?=planks|log|wood|stairs|slab|fence|door|trapdoor|sign|button|pressure)`, 'g'), (_, s) => `${s || ''}${to}_`));

// what grows and lies around here, for the architect's list of materials
export function nearby(bot) {
    const near = name => bot.findBlocks({ matching: b => (name instanceof RegExp ? name.test(b.name) : b.name === name), maxDistance: 64, count: 8 }).length >= 4;
    const woods = {};
    for (const p of bot.findBlocks({ matching: b => /^(?!stripped).*_log$/.test(b.name), maxDistance: 64, count: 300 })) { const w = bot.blockAt(p).name.replace('_log', ''); woods[w] = (woods[w] || 0) + 1; }
    const wood = Object.entries(woods).sort((a, b) => b[1] - a[1])[0]?.[0] || 'oak';
    const list = [`${wood} wood in every form (log, planks, stairs, slab, fence, door, trapdoor, ladder, chest, barrel)`, 'cobblestone and its stairs, slabs and walls', 'torch', 'crafting_table', 'furnace'];
    for (const s of ['andesite', 'granite', 'diorite']) if (near(s)) list.push(s);
    if (near('sand')) list.push('glass_pane for windows');
    if (near('clay')) list.push('a few bricks');
    return { wood, text: `${list.join(', ')}. Use nothing else, and no stone bricks: everything has to be gathered by hand` };
}
