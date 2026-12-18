// What to do next, worked out from what the bot really has. Memory is 500 characters, so bots wrote down "need 6 blaze rods" for
// hours without ever writing that blaze rods need a nether portal. Also remembers where gear was dropped and where portals are.
import fs from 'fs';

const file = name => `./bots/${name}/coach.json`;
let book = null, bag = {};

function facts(bot) {
    if (!book) { try { book = JSON.parse(fs.readFileSync(file(bot.username), 'utf8')); } catch { book = {}; } }
    return book;
}
const save = bot => { try { fs.writeFileSync(file(bot.username), JSON.stringify(book)); } catch { /* no folder yet */ } };
export function remember(bot, key, value) { facts(bot)[key] = value; save(bot); }
export const recall = (bot, key) => facts(bot)[key];

const VALUABLE = /^(diamond.*|iron_(helmet|chestplate|leggings|boots|sword|pickaxe|ingot)|netherite.*|ender_pearl|ender_eye|blaze_(rod|powder)|obsidian|flint_and_steel|(water_|lava_)?bucket|shield|bow|crossbow|golden_apple|enchanted.*|.*_bed)$/;
function carried(bot) {
    const all = {};
    for (const i of bot.inventory.slots) if (i) all[i.name] = (all[i.name] || 0) + i.count;
    return all;
}
export const dimension = bot => String(bot.game?.dimension ?? '').replace('minecraft:', '');

// what is still lying around here that is worth carrying. solo_3 stood on its pile with a full bag, the pile counted as collected, and it
// walked off without the 6 blaze rods and the diamond pickaxe
export const gearAround = (bot, r = 16) => Object.values(bot.entities).filter(e => e.name === 'item' && e.position.distanceTo(bot.entity.position) < r && VALUABLE.test(e.getDroppedItem?.()?.name ?? ''));

// Fortresses seen, and the ground already looked at. Bots found five and wrote "no path" or nothing at all: the nearest brick was the foot of
// a pillar down in the lava. solo_15 had three beside its portal and walked 1700 blocks the other way. So remember a floor to stand on.
const SIGHT = 88; // blocks around the bot whose chunks are loaded
export function lookAround(bot) {
    if (dimension(bot) !== 'the_nether' || !bot.entity) return null;
    const me = bot.entity.position, flat = p => Math.hypot(p.x - me.x, p.z - me.z);
    const seen = recall(bot, 'looked') ?? [];
    if (!seen.some(([x, z]) => Math.hypot(x - me.x, z - me.z) < 32)) remember(bot, 'looked', [...seen, [Math.round(me.x), Math.round(me.z)]].slice(-300));
    let known = recall(bot, 'fortress') ?? [];
    // a cage somebody broke stayed in the book for good, and its bot was sent back to hunt there all night
    const gone = f => { if (!f.spawner || flat(f.spawner) > 80) return false; const b = bot.blockAt(me.clone().set(f.spawner.x, f.spawner.y, f.spawner.z)); return !!b && b.name !== 'spawner'; };
    if (known.some(gone)) remember(bot, 'fortress', known = known.map(f => gone(f) ? { ...f, spawner: null } : f));
    if (known.some(f => f.floor && f.spawner && flat(f) < 100)) return null;
    const solid = p => bot.blockAt(p)?.boundingBox === 'block', brick = bot.registry.blocksByName.nether_bricks.id;
    const bricks = bot.findBlocks({ matching: brick, maxDistance: SIGHT, count: 600 });
    if (bricks.length < 8) return null;
    const floor = bricks.filter(p => !solid(p.offset(0, 1, 0)) && !solid(p.offset(0, 2, 0)) && bot.blockAt(p.offset(0, 1, 0))?.name !== 'lava'
        && [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([x, z]) => bot.blockAt(p.offset(x, 0, z))?.type === brick).length >= 3);
    const at = floor.sort((a, b) => a.distanceTo(me) - b.distanceTo(me))[0] ?? bricks[0];
    const cage = bot.findBlocks({ matching: bot.registry.blocksByName.spawner.id, maxDistance: SIGHT, count: 1 })[0];
    const old = known.find(f => Math.hypot(f.x - at.x, f.z - at.z) < 150);
    if (old && (old.floor || !floor.length) && (old.spawner || !cage)) return null;
    const now = { x: at.x, y: at.y + 1, z: at.z, floor: !!floor.length, spawner: cage ? { x: cage.x, y: cage.y, z: cage.z } : old?.spawner ?? null };
    if (old?.floor) Object.assign(now, { x: old.x, y: old.y, z: old.z, floor: true });
    remember(bot, 'fortress', [...known.filter(f => f !== old), now]);
    return now;
}
// Walked all through, and no blaze spawner stands in it: on to the next one.
export function fortressEmpty(bot, f) { remember(bot, 'fortress', (recall(bot, 'fortress') ?? []).map(o => Math.hypot(o.x - f.x, o.z - f.z) < 150 && !o.spawner ? { ...o, empty: true } : o)); }
export function nearestFortress(bot) {
    const me = bot.entity.position;
    return (recall(bot, 'fortress') ?? []).filter(f => !f.empty && !(f.misses >= 4 && Date.now() - (f.missed || 0) < 600000)) /* not for good: solo_16 wrote off a blaze cage in half a minute */.sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z))[0] ?? null;
}

// call once per bot: keeps the last living inventory, so a death can say what was lost
export function watch(bot) {
    setInterval(() => { try { if (bot.health > 0) lookAround(bot); } catch (err) { console.error('lookAround:', err.message); } }, 10000);
    setInterval(() => {
        if (!(bot.health > 0) || !bot.entity) return;
        const now = carried(bot);
        if (Object.keys(now).length || !Object.keys(bag).length) bag = now;
        const d = recall(bot, 'drop');
        if (d && d.dim === dimension(bot) && Math.hypot(bot.entity.position.x - d.x, bot.entity.position.y - d.y, bot.entity.position.z - d.z) < 3 && !gearAround(bot).length) remember(bot, 'drop', null);
    }, 1000);
}
export function noteDeath(bot, pos, trap) {
    const lost = Object.entries(bag).filter(([n]) => VALUABLE.test(n));
    const worth = lost.reduce((n, [name, c]) => n + (/diamond_(?!horse)|ender|blaze|obsidian/.test(name) ? 5 : 2) * Math.min(c, 4), 0);
    const old = recall(bot, 'drop');
    bag = {};
    if (trap || !pos || worth < 6 || (old && old.worth > worth)) return; // a second death on the way back must not erase the first pile
    remember(bot, 'drop', { x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z), dim: dimension(bot), worth, t: Date.now(), items: lost.slice(0, 12).map(([n, c]) => (c > 1 ? `${c} ${n}` : n)).join(', '), tries: 0 });
}

const FOOD = /^(cooked_.*|bread|apple|golden_apple|golden_carrot|baked_potato|carrot|potato|beetroot|melon_slice|sweet_berries|mushroom_stew|rabbit_stew|pumpkin_pie|beef|porkchop|mutton|cookie)$/;

// No pickaxe, no progress: 29 of every 100 hours went by without one, a third of that with the makings in the bag, and in the nether the next
// step never mentioned it. Says what to do from what is really in the bag.
function noPickaxe(bot, has, dim) {
    if (Object.keys(has).some(k => k.endsWith('_pickaxe'))) return '';
    const sum = re => Object.entries(has).reduce((s, [k, c]) => s + (re.test(k) ? c : 0), 0);
    const planks = sum(/_planks$/) + 4 * sum(/_log$|^(crimson|warped)_stem$/), sticks = has.stick || 0, table = has.crafting_table ? 0 : 4;
    const stone = Math.max(has.cobblestone || 0, has.cobbled_deepslate || 0, has.blackstone || 0) >= 3;
    const wood = head => planks >= table + (sticks >= 2 ? 0 : 2) + head;
    const why = 'YOU HAVE NO PICKAXE: by hand every block takes five times as long and drops nothing. ';
    if (stone && wood(0)) return `${why}You carry what it takes: !craftRecipe("stone_pickaxe", 1) now.`;
    if (wood(3)) return `${why}You carry what it takes: !craftRecipe("wooden_pickaxe", 1) now, then 8 stone for a stone_pickaxe, a stone_sword and a spare.`;
    if (dim === 'the_nether') return `${why}You need ${stone ? '1 log' : '3 logs'}. Here crimson_stem and warped_stem are the logs (!searchForBlock("crimson_stem", 100), then !collectBlocks("crimson_stem", 3)) and blackstone is the cobblestone. None in sight? Go home with !usePortal and make two there.`;
    if (bot.entity.position.y < 50) return `${why}There is no wood down here: !goToSurface digs a staircase up by hand, use it again until you are out. Then get 12 logs.`;
    return '';
}

export function nextStep(bot) {
    const has = carried(bot), n = name => has[name] || 0, any = re => Object.entries(has).reduce((s, [k, c]) => s + (re.test(k) ? c : 0), 0);
    const dim = dimension(bot), p = bot.entity.position, portal = recall(bot, 'portal');
    const rods = n('blaze_rod') + n('blaze_powder') / 2, pearls = n('ender_pearl') + n('ender_eye'), eyes = n('ender_eye');
    const armor = ['helmet', 'chestplate', 'leggings', 'boots'].filter(a => any(new RegExp(`^(iron|diamond|netherite)_${a}$`))).length;
    const food = any(FOOD);
    const bare = noPickaxe(bot, has, dim);
    const drop = recall(bot, 'drop'), lies = drop && Date.now() - drop.t < 5 * 3600e3 && drop.tries < 6;
    if (dim === 'the_nether') {
        if (bare) return bare;
        if (!food && bot.health < 12) return 'You are hurt in the NETHER with no food, so you cannot heal here: go back with !usePortal, eat and heal at home, come back with 10 cooked meat.';
        if (lies && drop.dim === dim) return `GET YOUR GEAR BACK first: ${drop.items} still lie where you died, at (${drop.x}, ${drop.y}, ${drop.z}), ${Math.round(Math.hypot(p.x - drop.x, p.z - drop.z))} blocks from here: !goToCoordinates(${drop.x}, ${drop.y}, ${drop.z}, 1). What killed you may still be there: grab it, put the armor on, then fight or leave.`;
        if (rods < 6 && !any(/_sword$/)) {
            const sticks = n('stick') + 2 * any(/_planks$/) + 8 * any(/_log$|^(crimson|warped)_stem$/), iron = n('iron_ingot') >= 2;
            return sticks ? `You have no SWORD, and blazes kill you without one: !craftRecipe("${iron ? 'iron' : 'stone'}_sword", 1)${iron ? '' : ' (2 blackstone or cobblestone)'}.` : 'You have no SWORD and no wood for one, and the trees here stand by the lava: go home with !usePortal, make an iron or stone sword there and come back with 6 logs.';
        }
        if (rods < 6) {
            const f = nearestFortress(bot), cage = f?.spawner ?? f, far = f ? Math.round(Math.hypot(p.x - cage.x, p.z - cage.z)) : 0;
            const job = !f ? 'You have not seen a fortress yet: !findFortress looks where you have not been. Use it again and again until it finds one; do not !travel by yourself, it keeps track.'
                : far > 40 ? `You know a fortress at (${cage.x}, ${cage.y}, ${cage.z}), ${far} blocks from here: !findFortress takes you there.`
                : !f.spawner && !Object.values(bot.entities).some(e => e.name === 'blaze' && e.position.distanceTo(p) < 40) ? 'You are at a fortress, but have not found its blaze spawner: !findFortress walks through it to look for one, and goes on to the next fortress if there is none. !huntBlazes finds nothing here until then.'
                : `You are at the fortress: !huntBlazes(${6 - Math.floor(rods)}). Never break the blaze spawner, all the rods come from it.`;
            return `You are in the NETHER. Get 6 blaze rods (you have ${Math.floor(rods)}). ${job} Do not dig down, lava is everywhere.`;
        }
        return `You have the blaze rods. Go home through the portal: !usePortal.`;
    }
    const pick = any(/_pickaxe$/);
    // by day and not far: straight there. solo_3 was sent for 12 logs first, with diamond tools and a suit of iron lying 180 blocks away
    const walk = lies && drop.dim === dim ? Math.round(Math.hypot(p.x - drop.x, p.z - drop.z)) : Infinity;
    if (walk < 300 && bot.time?.timeOfDay < 11000 && bot.health >= 14) return `GET YOUR GEAR BACK NOW, it is day: ${drop.items} lie where you died, at (${drop.x}, ${drop.y}, ${drop.z}) in the overworld, ${walk} blocks from here (older places in your memory are out of date). No need for wood or tools first: !goToCoordinates(${drop.x}, ${drop.y}, ${drop.z}, 1).`;
    if (!pick) return bare || 'Get 12 logs (!collectBlocks with the log type around you; no trees in sight means !travel): that is a table, the tools, and spare wood for the next pickaxes. Then craft a wooden_pickaxe.';
    if (lies && drop.dim === dim) {
        const far = Math.round(Math.hypot(p.x - drop.x, p.z - drop.z));
        return `GET YOUR GEAR BACK: ${drop.items} still lie where you died, at (${drop.x}, ${drop.y}, ${drop.z}), ${far} blocks from here. Items do not disappear while you are far away. Carry a stone_sword and some food, go by day: !goToCoordinates(${drop.x}, ${drop.y}, ${drop.z}, 1).`;
    }
    if (!any(/(stone|iron|diamond|netherite)_pickaxe$/)) return 'Mine 24 stone (!collectBlocks("stone", 24)): 2 stone_pickaxes (one spare), stone_sword, furnace, and some over.';
    // solo_3 died with 6 blaze rods and all its gear in the nether, woke up in the overworld, heard nothing of it and started over with wood
    if (lies && drop.dim === 'the_nether' && portal) {
        // at the portal with a full stomach it was still told to fetch food and logs, and walked off to look through chests
        if (Math.hypot(p.x - portal.x, p.y - portal.y, p.z - portal.z) < 24 && bot.health >= 14) return `YOUR GEAR LIES IN THE NETHER, at (${drop.x}, ${drop.y}, ${drop.z}), and you are at your portal: !usePortal now, then !goToCoordinates(${drop.x}, ${drop.y}, ${drop.z}, 1). There: ${drop.items}. You need nothing else for this trip.`;
        const missing = [!any(/_sword$/) && 'a stone_sword', food < 5 && '5 cooked food', any(/^(cobblestone|cobbled_deepslate)$/) < 20 && '20 cobblestone'].filter(Boolean);
        return `YOUR GEAR LIES IN THE NETHER, do not start over: ${drop.items}, where you died at (${drop.x}, ${drop.y}, ${drop.z}) there. Items do not disappear while nobody is near them. ` +
            (missing.length ? `First get ${missing.join(', ')}, no more than that. Then go` : 'Go') + ` to your portal: !goToCoordinates(${portal.x}, ${portal.y}, ${portal.z}, 3), then !usePortal.`;
    }
    if (!any(/(iron|diamond|netherite)_pickaxe$/)) return 'Get an iron_pickaxe: mine 3 iron_ore, smelt with coal or planks, craft.';
    if (!any(/(iron|diamond|netherite)_sword$/) || armor < 4) return `Get an iron_sword and full iron armor (24 iron for all four pieces; you have ${armor} of 4). Without them every trip ends in death.`;
    if (!any(/bucket$/)) return 'Craft a bucket (3 iron_ingot).';
    if (!portal) {
        if (n('obsidian') < 10 && !any(/(diamond|netherite)_pickaxe$/)) return `Get a diamond_pickaxe: 3 diamonds. Diamond ore is at y -50 to -60: !searchForBlock("deepslate_diamond_ore", 64) down there, !collectBlocks("deepslate_diamond_ore", 3).`;
        if (n('obsidian') < 10) return `Get 10 obsidian (you have ${n('obsidian')}): !collectBlocks("obsidian", ${10 - n('obsidian')}). None near? !makeObsidian turns a lava pool into it with your water_bucket.`;
        if (!n('flint_and_steel')) return n('flint') ? 'Craft flint_and_steel (1 iron_ingot + 1 flint).' : 'Dig gravel until a flint drops (!collectBlocks("gravel", 10)), then craft flint_and_steel (1 iron_ingot + 1 flint).';
        if (food < 8) return `You have everything for the portal, but only ${food} food. Without food you cannot heal in the nether and die there: hunt animals and cook until you have 10 (!searchForEntity("cow", 100)), then !buildNetherPortal.`;
        return 'You have everything for the NETHER: use !buildNetherPortal now. It builds, lights and enters the portal.';
    }
    if (rods < 6 && eyes < 12 && food < 8) return `Get ready for the nether: you have ${food} food, take 10 cooked meat, or you cannot heal there. Hunt and cook first. Your portal is at (${portal.x}, ${portal.y}, ${portal.z}).`;
    // a fortress is hundreds of blocks of tunnel away, two blocks of netherrack for each: an iron pickaxe is gone after 125, a stone one after 65
    const wood = any(/_log$/) + any(/_planks$/) / 4, stone = any(/^(cobblestone|cobbled_deepslate|blackstone)$/);
    const short = [wood < 6 && `${Math.ceil(8 - wood)} more logs (!collectBlocks("oak_log", ${Math.ceil(8 - wood)}))`, stone < 48 && `${64 - stone} more cobblestone (!collectBlocks("stone", ${64 - stone}))`].filter(Boolean);
    if (rods < 6 && eyes < 12 && short.length) return `Stock up for the nether: pickaxes wear out on the way to a fortress and there is hardly anything there to make new ones from. Get ${short.join(' and ')}. Then to your portal at (${portal.x}, ${portal.y}, ${portal.z}) and !usePortal.`;
    if (rods < 6 && eyes < 12) return `Your nether portal is at (${portal.x}, ${portal.y}, ${portal.z}). You have the food, wood and stone for it: go there and !usePortal, to get 6 blaze rods.`;
    if (pearls < 12) return `Get 12 ender pearls (you have ${pearls}). ${p.y < 55 ? 'You are underground, there are hardly any here: !goToSurface first. ' : ''}Endermen stand around in the open at night and in the nether: !huntPearls(${Math.min(12 - pearls, 4)}) with full health and 12 spare blocks.`;
    if (eyes < 12) return 'Craft blaze_powder from the rods, then 12 ender_eye (1 powder + 1 pearl each).';
    return 'You have 12 eyes of ender. Find the stronghold, fill the end portal frame with the eyes, go in with a bow, food and blocks, and kill the dragon.';
}
// The steps name what the next tool needs, and bots got exactly that: 204 times the last pickaxe broke with nothing to make another, 19 hours
// in all without one. So also say how worn it is and which spares are missing.
function spares(bot) {
    if (recall(bot, 'drop')?.dim === 'the_nether') return ''; // one thing at a time: the gear first
    const has = carried(bot), any = re => Object.entries(has).reduce((s, [k, c]) => s + (re.test(k) ? c : 0), 0);
    const picks = bot.inventory.items().filter(i => /^(stone|iron|diamond|netherite)_pickaxe$/.test(i.name));
    if (!picks.length) return '';
    const uses = picks.reduce((n, i) => n + i.maxDurability - i.durabilityUsed, 0);
    const wood = any(/_(log|stem)$/) + (any(/_planks$/) + n2(has.stick)) / 4, stone = any(/^(cobblestone|cobbled_deepslate|blackstone)$/), food = any(FOOD);
    const short = [wood < 5 && `${Math.ceil(8 - wood)} more logs`, stone < 16 && '16 cobblestone', food < 4 && 'food for the way'].filter(Boolean);
    const worn = uses < 60 ? `Your pickaxe${picks.length > 1 ? 's have' : ' has'} only ${uses} blocks left. ` : '';
    if (!short.length && !worn) return '';
    const up = dimension(bot) === 'overworld' && bot.entity.position.y > 55;
    return `\nSPARES: ${worn}${short.length ? `You carry too little to replace what breaks: ${up ? 'before you go down or far away, get' : 'when you are next at the surface, get'} ${short.join(', ')}.` : 'You have the wood and stone for a new one: craft it now.'}`;
}
const n2 = sticks => (sticks || 0) / 2;

// which spawners are fine to break: all but the ones in the nether
function dungeon(bot) {
    if (dimension(bot) !== 'overworld') return '';
    const cage = bot.findBlock({ matching: bot.registry.blocksByName.spawner.id, maxDistance: 16 })?.position;
    return cage ? `\nMOB SPAWNER at (${cage.x}, ${cage.y}, ${cage.z}): mobs come out of it without end while you are near. This one is fine to break, with a pickaxe: !collectBlocks("spawner", 1). Or leave.` : '';
}

export function coachContext(bot) {
    try { return `\nNEXT STEP toward the dragon: ${nextStep(bot)}${spares(bot)}${dungeon(bot)}`; } catch (err) { console.error('coach:', err); return ''; }
}
