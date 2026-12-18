// What is not his stays standing. He plays with a person: their house is no quarry, no shortcut and no mess to clear up, and their
// chests are not loot. He knows what he placed himself (bots/<name>/placed.json) and where his own buildings are; anything else that
// somebody has clearly made belongs to somebody else. Off for a solo run, where villages are there to be used.
import fs from 'fs';
import path from 'path';
import settings from './settings.js';

const MADE = /(_planks|_stairs|_slab|_door|_trapdoor|_fence|_fence_gate|_wall|_bed|_wool|_carpet|_sign|_banner|_button|_pressure_plate|_concrete|_glazed_terracotta|_shulker_box|_candle|bricks|glass|glass_pane|lantern|torch|_rail)$|^(stripped_.*|smooth_.*|polished_.*|chiseled_.*|cut_.*|rail|chest|trapped_chest|ender_chest|barrel|crafting_table|furnace|smoker|blast_furnace|bookshelf|chiseled_bookshelf|lectern|ladder|anvil|chipped_anvil|damaged_anvil|beacon|brewing_stand|cauldron|composter|enchanting_table|flower_pot|potted_.*|grindstone|hay_block|hopper|dropper|dispenser|iron_bars|iron_block|gold_block|diamond_block|copper_block|jukebox|lever|loom|note_block|observer|piston|sticky_piston|redstone_.*|repeater|comparator|target|tnt|scaffolding|smithing_table|stonecutter|cartography_table|fletching_table|bell|campfire|soul_campfire|item_frame|painting|quartz_block|candle)$/;
// Walls are made of these as well. Cobblestone hardly ever lies around by itself, so outside a ruin somebody put it there. A log belongs
// to a tree when leaves grow on it; a log with no tree around it is a wall. Both found by a reviewer: a plain cobblestone house had 0 of
// its 73 blocks protected when only blocks close to a door or a torch counted
const STONEWORK = /^(cobblestone|cobbled_deepslate)$/, LOG = /_(log|wood|stem|hyphae)$/, EARTH = /^(dirt|grass_block|coarse_dirt|stone|deepslate|andesite|diorite|granite|terracotta|.*_terracotta|obsidian|sand|sandstone|red_sand)$/;
const RUIN = /^(mossy_cobblestone|mossy_stone_bricks|cracked_.*|infested_.*|spawner|trial_spawner|chiseled_sandstone|gilded_blackstone|polished_blackstone.*|crying_obsidian|netherrack|nether_bricks|end_stone_bricks|purpur_.*|prismarine.*|suspicious_.*|sculk.*|cobweb|chiseled_tuff.*|waxed_.*)$/;
const id = p => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;
const NEXT = []; for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) if (x || y || z) NEXT.push([x, y, z]);

export const isMade = name => MADE.test(name);
export const placedByMe = (bot, p) => !!bot.claims?.placed.has(bot.claims.key(p));
const his = (c, p) => c.placed.has((c.key || id)(p)) || c.mine(p);
export const isMine = (bot, p) => !bot.claims?.on() || his(bot.claims, p);

function ruinNear(bot, p) {
    for (let y = -2; y <= 3; y++) for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) if (RUIN.test(bot.blockAt(p.offset(x, y, z), false)?.name || '')) return true;
    return false;
}

// follow the logs that touch each other: leaves that grew there make it a tree, a door or a window makes it a house, neither is a wall too
function builtOfLogs(bot, c, p) {
    const list = [p], found = new Set([id(p)]);
    let tree = false, house = false;
    for (let i = 0; i < list.length && i < 300 && !house; i++) for (const [x, y, z] of NEXT) {
        const q = list[i].offset(x, y, z), b = bot.blockAt(q);
        if (!b) continue;
        if (/_leaves$/.test(b.name) && b.getProperties?.().persistent !== true) tree = true;
        else if (LOG.test(b.name) && !found.has(id(q))) { found.add(id(q)); list.push(q); }
        else if (MADE.test(b.name) && Math.abs(x) + Math.abs(y) + Math.abs(z) === 1 && !his(c, q)) { house = true; break; }
    }
    return { is: house || !tree, all: found };
}

// is this block part of something another player made? `near` = he means to dig it, so earth gets a closer look too
export function theirs(bot, block, near = false) {
    const c = bot.claims;
    if (!c || !block?.position || !c.on()) return false;
    const p = block.position, name = block.name;
    if (!MADE.test(name) && !STONEWORK.test(name) && !LOG.test(name) && !(near && EARTH.test(name))) return false;
    if (his(c, p) || c.permit?.name === name && c.permit.at.distanceTo(p) <= c.permit.r) return false;
    if (MADE.test(name)) return true;
    if (EARTH.test(name)) { // a wall of it is one thick and stands free on both sides; a hillside does not
        const open = (x, z) => bot.blockAt(p.offset(x, 0, z), false)?.boundingBox === 'empty';
        return open(1, 0) && open(-1, 0) && !open(0, 1) && !open(0, -1) || open(0, 1) && open(0, -1) && !open(1, 0) && !open(-1, 0);
    }
    const k = id(p), had = c.seen.get(k);
    if (had && Date.now() - had.t < 30000) return had.is;
    if (c.seen.size > 20000) c.seen.clear();
    if (LOG.test(name)) { const r = builtOfLogs(bot, c, p); for (const q of r.all) c.seen.set(q, { t: Date.now(), is: r.is }); return r.is; }
    const is = !ruinNear(bot, p);
    c.seen.set(k, { t: Date.now(), is });
    return is;
}

// Walled in with nowhere to go: then stone and logs may go, whoever put them there. He may have done it himself before he kept a list
function boxedIn(bot) {
    const c = bot.claims, me = bot.entity.position.floored();
    if (c.box && Date.now() - c.box.t < 1500) return c.box.is;
    const open = p => { const b = bot.blockAt(p, false); return !b || b.boundingBox === 'empty' || /_door$|_gate$|trapdoor$/.test(b.name) && !/iron/.test(b.name); };
    const list = [me], found = new Set([id(me)]);
    for (let i = 0; i < list.length && list.length < 14; i++) for (const [x, y, z] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [1, 1, 0], [-1, 1, 0], [0, 1, 1], [0, 1, -1], [1, -1, 0], [-1, -1, 0], [0, -1, 1], [0, -1, -1]]) {
        const q = list[i].offset(x, y, z);
        if (!found.has(id(q)) && open(q) && open(q.offset(0, 1, 0)) && (y < 1 || open(list[i].offset(0, 2, 0)))) { found.add(id(q)); list.push(q); }
    }
    c.box = { t: Date.now(), is: list.length < 14 };
    return c.box.is;
}
const closed = (bot, block) => theirs(bot, block) && (MADE.test(block.name) || !boxedIn(bot));

// the nearest chest or furnace he may use by himself; what others own only when a player told him to
export function nearestOf(bot, type, range, { ordered = true } = {}) {
    const c = bot.claims, all = bot.findBlocks({ matching: b => b.name === type, maxDistance: range, count: 40 }).sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position));
    const p = !c || !c.on() || ordered && c.ordered() ? all[0] : all.find(q => his(c, q));
    return p ? bot.blockAt(p) : null;
}
// a furnace: his own first, so nobody's iron ends up in his bag
export const myFurnace = (bot, range) => nearestOf(bot, 'furnace', range, { ordered: false }) || nearestOf(bot, 'furnace', range);

// "Tear that wall down" is leave to do it. "Dont break my house, just get logs" and "cut down a tree for me" are not, though the words are
// there: so it has to be a command, with nothing but please and can you before it, and what it names has to be something people build. It counts
// for what stands around the player. When in doubt the answer is no: that costs a question, a wrong yes costs a house
const ASK = /^(hey|ok|okay|alright|yo|bro|dude|man|can|could|would|will|you|u|ya|pls|plz|please|go|now|then|and|just|lets|let's|help|me|i|want|wanna|need|to|so|also|first|next|a?gain|scout)$/;
const TEAR = /\b(?:(?:tear|take|pull|knock|rip|bring|break|chop|cut)\s+(?:down|apart|out)\s+|(?:demolish|destroy|dismantle|remove|break|smash|get rid of|clear away|knock over)\s+)(?:up\s+)?((?:[\w']+\s*){1,5})/i;
const TEAR_IT = /\b(?:tear|take|pull|knock|rip|bring|break|chop|cut)\s+((?:[\w']+\s+){1,5})(?:down|apart)\b/i;
const BUILT = /^(walls?|houses?|home|roofs?|sheds?|buildings?|fences?|gates?|towers?|floors?|ceilings?|cabins?|huts?|bridges?|box|doors?|windows?|stairs|stairway|pillars?|barns?|rooms?|base|farm|shelter|ruins?|thing|this|that|these|those|it|them)$/i;
const ENDS = /^(by|near|at|in|on|from|next|behind|around|outside|inside|for|with|of|under|over|beside|and|then|but|so|because|when|before|after|to)$/i;
export function leaveToTearDown(text, name = '') {
    if (/\b(don'?t|do not|not|never|without|leave|stop|no)\b/i.test(text)) return false;
    return text.split(/[,.;!?\n]+|\b(?:and|then|but)\b/i).some(part => {
        const m = TEAR_IT.exec(part) || TEAR.exec(part);
        if (!m || !part.slice(0, m.index).toLowerCase().split(/\s+/).every(w => !w || w === name.toLowerCase() || ASK.test(w))) return false;
        const words = m[1].trim().split(/\s+/), end = words.findIndex(w => ENDS.test(w)), what = end < 0 ? words : words.slice(0, end);
        return !!what.length && BUILT.test(what[what.length - 1]);
    });
}
export function permitFor(agent, type) {
    const h = agent.heard, at = h && agent.bot.players[h.from]?.entity?.position;
    if (!at || Date.now() - h.t > 180000 || !leaveToTearDown(h.text, agent.name)) return null;
    return MADE.test(type) || STONEWORK.test(type) || LOG.test(type) ? { name: type, at: at.clone(), r: 12 } : null;
}

// A chest is loot when it stands in an old ruin, and not when it stands in a field or in a house somebody lives in
export const theirChest = (bot, p) => !!bot.claims?.on() && !ruinNear(bot, p);

// `on` = does he have company, `boxes` = [{min, max}] of his own buildings and fields
export function guard(agent, { on = () => settings.company || !!agent.base?.on, boxes = () => [] } = {}) {
    const bot = agent.bot, file = path.join('bots', agent.name, 'placed.json');
    let saved = [], own = { t: 0, list: [] }, timer = null;
    try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* nothing placed yet */ }
    const world = () => String(bot.game?.dimension || 'overworld').replace('minecraft:', ''), key = p => `${world()} ${id(p)}`; // the same numbers are another place in the nether
    const mine = p => {
        if (world() !== 'overworld') return false; // all his buildings are up here
        if (Date.now() - own.t > 10000) { try { own = { t: Date.now(), list: boxes() }; } catch { own.t = Date.now(); } }
        return own.list.some(({ min, max }) => p.x >= min.x - 1 && p.x <= max.x + 1 && p.y >= min.y - 2 && p.y <= max.y + 1 && p.z >= min.z - 1 && p.z <= max.z + 1);
    };
    const c = bot.claims = { on, mine, key, ordered: () => !!agent.onOrder, placed: new Set(saved), seen: new Map(), permit: null };
    const save = () => { if (on()) timer ??= setTimeout(() => { timer = null; try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify([...c.placed].slice(-20000))); } catch { /* next time */ } }, 1000); };
    // every block he places goes through here, the pathfinder's and the builder's too
    const put = bot._genericPlace;
    bot._genericPlace = async (ref, face, options) => {
        const k = key(ref.position.plus(face)), had = c.placed.has(k);
        c.placed.add(k);
        if (c.placed.size > 20000) c.placed.delete(c.placed.values().next().value);
        try { const r = await put(ref, face, options); save(); return r; } catch (e) { if (!had && bot.blockAt(ref.position.plus(face))?.boundingBox !== 'block') c.placed.delete(k); throw e; }
    };
    const dig = bot.dig;
    bot.dig = async (block, ...rest) => {
        // with his head inside it he would suffocate: that is the one exception
        const head = bot.entity.position.offset(0, 1.62, 0).floored();
        if (closed(bot, block) && !block.position.equals(head)) throw new Error(`that ${block.name} belongs to somebody else`);
        const k = key(block.position);
        const r = await dig(block, ...rest);
        if (c.placed.delete(k)) save();
        return r;
    };
    // and no way leads through it
    const set = bot.pathfinder.setMovements, barred = b => (closed(bot, b) ? 100 : 0);
    bot.pathfinder.setMovements = m => { if (!m.exclusionAreasBreak.includes(barred)) m.exclusionAreasBreak.push(barred); return set.call(bot.pathfinder, m); };
}
