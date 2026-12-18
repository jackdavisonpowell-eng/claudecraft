// Survival reflexes that never wait for the model. Run 4: 14 of 14 traced deaths had no armor and no sword, most of them
// at night in the open, and the model ignored the sunset message every time. So: dig in at dusk, run from fights that
// can't be won, back off from creepers, and swim to air along a real path.
import { theirChest } from './claims.js';
import pf from 'mineflayer-pathfinder';
import Vec3 from 'vec3';
import fs from 'fs';
import * as mc from '../utils/mcdata.js';
import settings from './settings.js';
import { coachContext } from './coach.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const AIR = new Set(['air', 'cave_air', 'void_air']);
const isAir = b => !!b && AIR.has(b.name);
const isWater = b => !!b && (b.name === 'water' || b.name === 'bubble_column' || b.name.includes('seagrass') || b.name.includes('kelp'));
const isLiquid = b => isWater(b) || b?.name === 'lava';
const isSolid = b => !!b && b.boundingBox === 'block';

const TIER = { netherite: 5, diamond: 4, iron: 3, stone: 2, copper: 2, golden: 1, wooden: 1 };
const tierOf = name => TIER[name.split('_')[0]] || 0;
const isWeapon = name => name.endsWith('_sword') || (name.endsWith('_axe') && !name.includes('pickaxe'));

// the old version sorted by item.attackDamage, which mineflayer items don't have, so it equipped whatever came first
export function bestWeapon(bot) {
    const items = bot.inventory.items();
    const score = i => tierOf(i.name) * 2 + (i.name.endsWith('_sword') ? 1 : 0);
    const weapons = items.filter(i => isWeapon(i.name)).sort((a, b) => score(b) - score(a));
    return weapons[0] || items.find(i => i.name.endsWith('_pickaxe') || i.name.endsWith('_shovel')) || null;
}

export function armorPieces(bot) {
    return [5, 6, 7, 8].filter(slot => /^(iron|diamond|netherite|chainmail)_/.test(bot.inventory.slots[slot]?.name || '')).length;
}

// ready to be outside at night: a real weapon and most of an iron set
export function isGeared(bot) {
    const weapon = bestWeapon(bot);
    return !!weapon && isWeapon(weapon.name) && tierOf(weapon.name) >= 2 && armorPieces(bot) >= 3;
}

export function isNight(bot) {
    if (!String(bot.game.dimension).includes('overworld')) return false;
    const t = bot.time.timeOfDay;
    return t >= 12500 && t < 23400;
}

// open sky or only leaves overhead
export function isExposed(bot) {
    const p = bot.entity.position.floored();
    for (let y = p.y + 2; y < p.y + 60; y++) {
        const b = bot.blockAt(new Vec3(p.x, y, p.z));
        if (isSolid(b) && !b.name.includes('leaves')) return false;
    }
    return true;
}

// no pickaxe, no armor and nothing good in the bag: dying costs a few seconds, waiting out the night costs ten minutes
export const nothingToLose = bot => armorPieces(bot) === 0 && !bot.inventory.items().some(i => /_pickaxe$|^(iron|diamond|netherite)_|^raw_iron$|^diamond$|obsidian|pearl|blaze|bucket/.test(i.name));
// Jack, 2026-12-12: hiding in a hole makes it super hard to progress. 912 commands in 3 hours were refused at night. A stone sword and most of
// your health is enough to go out now that fights are picked by whether they can be won.
const nightReady = bot => { const w = bestWeapon(bot); return !!w && isWeapon(w.name) && !/^(wooden|golden)_/.test(w.name) && bot.health >= 12; };
export const nightLocked = bot => isNight(bot) && !isGeared(bot) && !nothingToLose(bot) && !nightReady(bot);

function threats(bot, range) {
    const me = bot.entity.position;
    return Object.values(bot.entities)
        .filter(e => e !== bot.entity && mc.isThreat(e, bot) && e.position.distanceTo(me) <= range && Math.abs(e.position.y - me.y) < 8)
        .sort((a, b) => a.position.distanceTo(me) - b.position.distanceTo(me));
}

// no digging or towering: standing still to break a block is how bots got hit from behind
function runMovements(bot) {
    const m = new pf.Movements(bot);
    m.canDig = false;
    m.allow1by1towers = false;
    m.scafoldingBlocks = [];
    m.liquidCost = 8;
    return m;
}

const runGoal = (mobs, dist) =>
    new pf.goals.GoalInvert(new pf.goals.GoalCompositeAny(mobs.map(e => new pf.goals.GoalFollow(e, dist))));

async function eatIfHurt(bot) {
    if (bot.food >= 20 || bot.health >= 16) return;
    const food = bot.inventory.items().filter(i => bot.registry.foodsByName[i.name] && !/rotten|spider|poison|pufferfish|raw_chicken/.test(i.name))
        .sort((a, b) => bot.registry.foodsByName[b.name].foodPoints - bot.registry.foodsByName[a.name].foodPoints)[0];
    if (!food) return;
    try { await bot.equip(food, 'hand'); await bot.consume(); } catch { /* interrupted by a hit */ }
}

// Sprint straight away over ground that is safe to run on. Instant, where a pathfinder plan takes half a second to start.
// Returns false when every direction is blocked within a few steps.
async function dash(bot, from, ms = 1300) {
    const me = bot.entity.position;
    const away = Math.atan2(me.z - from.z, me.x - from.x);
    const at = (x, y, z) => bot.blockAt(new Vec3(x, y, z));
    let best = null;
    for (let k = 0; k < 16; k++) {
        const turn = (k % 2 ? -1 : 1) * Math.ceil(k / 2) * Math.PI / 8;
        const a = away + turn;
        let y = Math.floor(me.y), steps = 0;
        for (; steps < 8; steps++) {
            const x = Math.floor(me.x + Math.cos(a) * (steps + 1)), z = Math.floor(me.z + Math.sin(a) * (steps + 1));
            if (isSolid(at(x, y, z))) y++; // one block up is a jump, two is a wall
            if (isSolid(at(x, y, z)) || isSolid(at(x, y + 1, z)) || isLiquid(at(x, y, z))) break;
            let drop = 0;
            while (drop < 4 && !isSolid(at(x, y - 1, z)) && !isLiquid(at(x, y - 1, z))) { y--; drop++; }
            if (drop > 3 || isLiquid(at(x, y - 1, z))) break;
        }
        const score = steps - Math.abs(turn) * 2;
        if (steps >= 4 && (!best || score > best.score)) best = { a, score };
    }
    if (!best) return false;
    bot.pathfinder.setGoal(null);
    await bot.look(Math.atan2(-Math.cos(best.a), -Math.sin(best.a)), 0, true);
    bot.setControlState('forward', true);
    bot.setControlState('sprint', true);
    const start = Date.now();
    while (Date.now() - start < ms && !bot.interrupt_code) {
        bot.setControlState('jump', bot.entity.isCollidedHorizontally);
        await sleep(50);
    }
    bot.clearControlStates();
    await brace(bot); // it kept up with us
    return true;
}

// A lit creeper this close catches whoever turns his back. Behind a raised shield, turned to it, the blast does nothing at all.
const lit = e => e.name === 'creeper' && Number(e.metadata?.[16]) === 1;
async function brace(bot) {
    const near = () => shielded(bot) && Object.values(bot.entities).filter(e => lit(e) && e.position.distanceTo(bot.entity.position) < 5).sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0];
    if (!near()) return false;
    bot.pvp.forceStop?.();
    bot.pathfinder.setGoal(null);
    bot.clearControlStates();
    const start = Date.now();
    try {
        for (let e; (e = near()) && Date.now() - start < 2500;) {
            await bot.lookAt(e.position.offset(0, e.height * 0.5, 0), true);
            if (!bot.usingHeldItem) bot.activateItem(true);
            await sleep(50);
        }
    } finally { bot.deactivateItem(); }
    return true;
}

export async function flee(bot, dist = 16, maxMs = 15000) {
    bot.pvp.stop();
    const start = Date.now();
    const close = threats(bot, 6)[0];
    if (!await brace(bot) && close) await dash(bot, close.position);
    bot.pathfinder.setMovements(runMovements(bot));
    let key = '';
    while (Date.now() - start < maxMs && !bot.interrupt_code) {
        if (await brace(bot)) { key = ''; continue; }
        const mobs = threats(bot, dist);
        if (!mobs.length) break;
        const now = mobs.map(e => e.id).sort().join();
        if (now !== key) { key = now; bot.pathfinder.setGoal(runGoal(mobs, dist + 1), true); }
        await sleep(150);
    }
    bot.pathfinder.setGoal(null);
    return !threats(bot, 8).length;
}

// One loop, 100 ms ticks, nothing awaited that can hang: an interrupt always lands within one tick.
const shielded = bot => bot.inventory.slots[45]?.name === 'shield';
const ARCHER = /^(skeleton|stray|bogged)$/;
export function seen(bot, e) { // nothing solid between our eyes and its chest
    const eye = bot.entity.position.offset(0, 1.62, 0), v = e.position.offset(0, e.height * 0.7, 0).minus(eye), n = Math.ceil(v.norm() * 3);
    for (let i = 1; i < n; i++) if (isSolid(bot.blockAt(eye.plus(v.scaled(i / n))))) return false;
    return true;
}
// The combat plugin only raises the shield after a hit has landed, so a bot walked up to a skeleton with its shield down and took every arrow.
// A skeleton shows when it draws its bow, and shoots a second later: be behind the shield, turned to it, for that moment only.
function archerWatch(bot) {
    const drawn = new Map(), loosed = new Map();
    return () => {
        const now = Date.now(), all = Object.values(bot.entities).filter(e => ARCHER.test(e.name) && e.position.distanceTo(bot.entity.position) < 16);
        for (const e of all) {
            if (Number(e.metadata?.[8]) & 1) { if (!drawn.has(e.id)) drawn.set(e.id, now); }
            else if (drawn.delete(e.id)) loosed.set(e.id, now);
        }
        return all.filter(e => (drawn.has(e.id) && now - drawn.get(e.id) > 450) || now - (loosed.get(e.id) ?? 0) < 150 + 35 * e.position.distanceTo(bot.entity.position))
            .filter(e => seen(bot, e)).sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0] ?? null;
    };
}

// Would we still stand after killing what is near? "Leave at 9 health" sent solo_3 running from one zombie for three minutes, with a diamond
// sword and a suit of iron on: no blocks for walls, too hungry to heal, so running could only lose. Two hits would have ended it.
const HITS = { zombie: 3, husk: 3, drowned: 4, zombie_villager: 3, spider: 2, cave_spider: 4, skeleton: 3, stray: 4, bogged: 3, silverfish: 1, slime: 2, enderman: 7, wither_skeleton: 9, piglin: 6, zombified_piglin: 6, pillager: 4, vindicator: 13 };
const ARMOR = { helmet: { leather: 1, golden: 2, chainmail: 2, iron: 2, diamond: 3, netherite: 3 }, chestplate: { leather: 3, golden: 5, chainmail: 5, iron: 6, diamond: 8, netherite: 8 }, leggings: { leather: 2, golden: 3, chainmail: 4, iron: 5, diamond: 6, netherite: 6 }, boots: { leather: 1, golden: 1, chainmail: 1, iron: 2, diamond: 3, netherite: 3 } };
export function fightCost(bot, mobs) {
    const weapon = bestWeapon(bot), swing = !weapon ? 1 : weapon.name.endsWith('_sword') ? 4 + ({ stone: 1, iron: 2, diamond: 3, netherite: 4 }[weapon.name.split('_')[0]] ?? 0) : weapon.name.endsWith('_axe') ? 7 : 2;
    const pace = weapon?.name.endsWith('_axe') ? 1.1 : 0.65;
    const armor = [5, 6, 7, 8].reduce((n, slot) => { const [of, piece] = (bot.inventory.slots[slot]?.name ?? '').split('_'); return n + (ARMOR[piece]?.[of] ?? 0); }, 0);
    let time = 0, cost = 0;
    if (mobs.some(mc.angered) && (under(bot) || canPerch(bot) && (raging(bot, 24).length === 1 || clearToClimb(bot)))) mobs = mobs.filter(e => e.name !== 'enderman'); // from above it can not touch us
    for (const e of mobs) { // one after the other, the nearest first, and all of them hitting until it is their turn
        if (e.name === 'creeper') return Infinity;
        const hp = Number(e.metadata?.[9]) || 20, hit = HITS[e.name] ?? 6;
        time += 0.6 + Math.ceil(hp / swing) * pace;
        // hitting and stepping back, about a fifth of what zombies could do got through in the tests, and up to 70% of what skeletons could
        cost += time * (ARCHER.test(e.name) ? 0.7 : e.name === 'enderman' ? 0.6 : 0.25) * hit * (1 - Math.min(20, Math.max(armor / 5, armor - hit / 2)) / 25);
    }
    return cost;
}
// with a room to wall up and heal in, only the sure wins; with nothing to hide behind, any fight that can be won
export function canWin(bot, range = 9) {
    const refuge = wallCount(bot) >= 9 && canHeal(bot);
    return fightCost(bot, threats(bot, range)) * (refuge ? 1.7 : 0.9) < bot.health;
}

export function nearSpawner(bot, reach) {
    const id = bot.registry.blocksByName.spawner?.id;
    return id === undefined ? null : bot.findBlock({ matching: id, maxDistance: reach });
}
// Sword fighting the 1.9 way. The combat plugin walked into a mob and stood there trading hits: a zombie only reaches 1.4 blocks, a sword 3.
// So: hit at full reach, step back while the sword recovers, hit again. Cornered, the shield goes up between two swings.
const BURNS = /lava|fire|magma|cactus|campfire|berry_bush|powder_snow|cobweb|wither_rose/;
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
export function reachTo(bot, e) { // from our eyes to the nearest point of its body, the way the server measures it
    const eye = bot.entity.position.offset(0, 1.62, 0), p = e.position, w = (e.width || 0.6) / 2, near = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    return eye.distanceTo(new Vec3(near(eye.x, p.x - w, p.x + w), near(eye.y, p.y, p.y + (e.height || 1.8)), near(eye.z, p.z - w, p.z + w)));
}
function canStep(bot, dx, dz) { // open, with ground to stand on at most one lower
    const me = bot.entity.position, y = Math.floor(me.y + 0.01);
    for (const far of [0.6, 1.2]) {
        const at = h => bot.blockAt(new Vec3(Math.floor(me.x + dx * far), y + h, Math.floor(me.z + dz * far)));
        if ([0, 1].some(h => isSolid(at(h)) || isLiquid(at(h)) || BURNS.test(at(h)?.name ?? ''))) return false;
        const floor = isSolid(at(-1)) ? at(-1) : isLiquid(at(-1)) ? null : at(-2);
        if (!isSolid(floor) || BURNS.test(floor.name)) return false;
    }
    return true;
}
const KEYS = ['forward', 'back', 'left', 'right', 'sprint'];
const stand = bot => { for (const k of KEYS) bot.setControlState(k, false); };
// one step with the eyes on the target: away from all of them, or up to the one
function footwork(bot, mobs, target, away) {
    const me = bot.entity.position, d = flat(target.position, me) || 1, f = { x: (target.position.x - me.x) / d, z: (target.position.z - me.z) / d };
    const worth = (x, z) => away ? Math.min(...mobs.map(e => flat(e.position, { x, z }))) : -flat(target.position, { x, z }) - (mobs.some(e => e.id !== target.id && flat(e.position, { x, z }) < 1.7) ? 2 : 0);
    let best = null, most = worth(me.x, me.z) + 0.2;
    for (const ahead of [-1, 0, 1]) for (const side of [0, -1, 1]) {
        if (!ahead && !side) continue;
        const n = Math.hypot(ahead, side), dx = (f.x * ahead - f.z * side) / n, dz = (f.z * ahead + f.x * side) / n, w = worth(me.x + dx, me.z + dz);
        if (w > most && canStep(bot, dx, dz)) { most = w; best = [ahead, side]; }
    }
    stand(bot);
    if (!best) return false;
    if (best[0]) bot.setControlState(best[0] > 0 ? 'forward' : 'back', true);
    if (best[1]) bot.setControlState(best[1] > 0 ? 'right' : 'left', true);
    if (!away && best[0] > 0) bot.setControlState('sprint', true);
    return true;
}
// rock two blocks above our feet and all around: no enderman fits in here, so do not step out to it
const under = bot => { const c = bot.entity.position.offset(0, 0.2, 0).floored(); for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) if (![0, 1, 2].some(y => isSolid(bot.blockAt(c.offset(x, y, z))))) return false; return true; };
async function duel(bot, near, weapon, st) {
    const held = near.find(e => e.id === st.id), gap = e => flat(e.position, bot.entity.position);
    const target = held && reachTo(bot, held) < reachTo(bot, near[0]) + 0.7 ? held : near[0];
    if (target.id !== st.id) { st.id = target.id; st.seen = Date.now(); }
    if (weapon && bot.heldItem?.name !== weapon.name) { await bot.equip(weapon, 'hand').catch(() => {}); return; }
    const reach = reachTo(bot, target), wait = bot.swingWait(), archer = ARCHER.test(target.name), guard = on => { if (on === !!st.guard) return; st.guard = on; if (on) bot.activateItem(true); else bot.deactivateItem(); };
    if (reach > 3.6) {
        guard(false);
        if (mc.angered(target) && under(bot)) { if (st.path) { bot.pathfinder.setGoal(null); st.path = null; } stand(bot); return; } // it comes to us
        // what walks up to us anyway is met standing, sword ready
        if (!archer && gap(target) < 7 && Date.now() - st.seen < 2000) { if (st.path) { bot.pathfinder.setGoal(null); st.path = null; } stand(bot); await bot.lookAt(target.position.offset(0, target.height * 0.7, 0), true); return; }
        // straight at it when the way is open: a path takes half a second to start, and a skeleton shoots every two
        if (seen(bot, target) && Math.abs(target.position.y - bot.entity.position.y) < 1.5) {
            if (st.path) { bot.pathfinder.setGoal(null); st.path = null; }
            await bot.lookAt(target.position.offset(0, target.height * 0.7, 0), true);
            if (footwork(bot, near, target, false)) return;
        }
        if (st.path !== target.id) { st.path = target.id; stand(bot); bot.pathfinder.setMovements(runMovements(bot)); bot.pathfinder.setGoal(new pf.goals.GoalFollow(target, 2), true); }
        return;
    }
    if (st.path) { bot.pathfinder.setGoal(null); st.path = null; stand(bot); }
    st.seen = Date.now();
    await bot.lookAt(target.position.offset(0, target.height * 0.7, 0), true);
    if (wait <= 0 && reach <= 2.95) { guard(false); bot.attack(target); return; }
    const close = near.filter(e => gap(e) < 4), pressed = close.some(e => gap(e) < (ARCHER.test(e.name) ? 0 : 2.6));
    const moved = pressed && wait > 0 ? footwork(bot, close, target, true) : reach > 2.9 && (wait <= 0 || archer) ? footwork(bot, close, target, false) : (stand(bot), false);
    guard(shielded(bot) && pressed && !moved && wait > 120);
}

// An enderman is 2.9 tall and hits nothing above its head: four blocks up it can not touch us, and the sword still reaches down to it.
// (At three it got us in the hop a hit makes it do.) Four blocks and two seconds, on any ground, where a roof takes eleven and a level field.
const PERCH = 4;
function perchPlan(bot) { // how many blocks to go up from here, 0 when there is no room or nothing to build with
    const c = bot.entity.position.offset(0, 0.2, 0).floored(), at = (x, y, z) => bot.blockAt(c.offset(x, y, z));
    let ground = -9; // the highest footing beside the column
    for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) if (x || z) for (let y = 4; y > ground; y--) if (isSolid(at(x, y - 1, z)) && !isSolid(at(x, y, z))) { ground = y; break; }
    const up = Math.max(0, ground + PERCH);
    if (up > 7 || !isSolid(at(0, -1, 0)) || wallCount(bot) < up) return -1;
    for (let y = 1; y < up + 2; y++) if (isSolid(at(0, y, 0)) || isLiquid(at(0, y, 0))) return -1;
    return up;
}
export const canPerch = bot => bot.entity.onGround && !bot.entity.isInWater && !bot.entity.isInLava && perchPlan(bot) >= 0;
// An enderman that is looked in the eyes stands still and does not hit, and within four blocks it jumps away. So keep our eyes on it while we
// need the time, to climb or to eat, and look away when we are ready for it. It works on one at a time.
async function glare(bot) {
    const e = raging(bot, 32).sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0];
    bot.staring = !!e;
    if (e) await bot.lookAt(e.position.offset(0, 2.55, 0), true);
    return e;
}
async function eatUnderGlare(bot, below) {
    const eyes = setInterval(() => { glare(bot); }, 50);
    try { return await eatToHeal(bot, below); } finally { clearInterval(eyes); bot.staring = false; }
}
export async function climb(bot, maxMs = 8000) {
    const begun = Date.now(), hp = bot.health;
    bot.pvp.stop(); bot.pathfinder.setGoal(null); stand(bot);
    bot.climbing = true; // a bite of food takes the blocks out of our hand halfway up
    try {
        while (Date.now() - begun < maxMs && !bot.interrupt_code && bot.health > 0) {
            for (let t = 0; t < 12 && !bot.entity.onGround; t++) { await glare(bot); await sleep(50); }
            const up = perchPlan(bot), item = wallBlock(bot);
            if (up <= 0) return up === 0;
            if (bot.health < hp - 4 && !clearToClimb(bot)) return false; // every hit throws us off again
            if (bot.heldItem?.name !== item.name) await bot.equip(item, 'hand');
            const c = bot.entity.position.offset(0, 0.2, 0).floored(), base = bot.blockAt(c.offset(0, -1, 0));
            if (Math.hypot(bot.entity.position.x - c.x - 0.5, bot.entity.position.z - c.z - 0.5) > 0.2) { await centre(bot, c); continue; }
            await glare(bot);
            bot.setControlState('jump', true);
            for (let t = 0; t < 24 && bot.entity.position.y < c.y + 1.02; t++) {
                if (bot.entity.position.y > c.y + 0.7) { bot.staring = false; await bot.lookAt(base.position.offset(0.5, 1, 0.5), true); } else await glare(bot); // a glance down to place the block
                await sleep(15);
            }
            bot.setControlState('jump', false);
            for (let t = 0; t < 4 && bot.entity.position.y >= c.y + 1 && !isSolid(bot.blockAt(c)); t++) await within(bot._placeBlockWithOptions(base, new Vec3(0, 1, 0), { swingArm: 'right', forceLook: true }), 100);
        }
        return perchPlan(bot) === 0;
    } finally { bot.climbing = bot.staring = false; bot.setControlState('jump', false); stand(bot); }
}
async function centre(bot, c) {
    for (let t = 0; t < 10 && Math.hypot(bot.entity.position.x - c.x - 0.5, bot.entity.position.z - c.z - 0.5) > 0.15; t++) {
        await bot.lookAt(new Vec3(c.x + 0.5, bot.entity.position.y + 0.8, c.z + 0.5), true);
        bot.setControlState('sneak', true); bot.setControlState('forward', true);
        await sleep(50);
        bot.setControlState('forward', false);
    }
    bot.setControlState('sneak', false);
}
const clearToClimb = bot => !raging(bot, 4).length; // two seconds without being hit
const raging = (bot, r) => Object.values(bot.entities).filter(e => mc.angered(e) && e.position.distanceTo(bot.entity.position) < r);
// up, then hit what comes within reach and eat in between, until it is dead or has calmed down
export async function fightFromAbove(bot, maxMs = 60000) {
    const begun = Date.now(), weapon = bestWeapon(bot);
    let quiet = Date.now();
    while (!bot.interrupt_code && bot.health > 0 && Date.now() - begun < maxMs) {
        if (bot.entity.onGround && perchPlan(bot) !== 0 && !(canPerch(bot) && await climb(bot))) return 'no perch';
        const c = bot.entity.position.offset(0, 0.2, 0).floored();
        if (bot.entity.onGround && flat(bot.entity.position, { x: c.x + 0.5, z: c.z + 0.5 }) > 0.25) await centre(bot, c);
        const foe = Object.values(bot.entities).filter(e => (mc.angered(e) || (e.name !== 'enderman' && mc.isThreat(e, bot))) && e.position.distanceTo(bot.entity.position) < 6 && reachTo(bot, e) < 2.95).sort((a, b) => mc.angered(b) - mc.angered(a) || reachTo(bot, a) - reachTo(bot, b))[0];
        if (raging(bot, 32).length) quiet = Date.now(); else if (Date.now() - quiet > 1500) return 'won';
        if (bot.health < 15 && bot.food < 20 && canHeal(bot)) { if (!await eatUnderGlare(bot, 15)) await sleep(100); continue; }
        if (foe && weapon) {
            if (bot.heldItem?.name !== weapon.name) await bot.equip(weapon, 'hand').catch(() => {});
            await bot.lookAt(foe.position.offset(0, Math.min(1.6, foe.height * 0.6), 0), true);
            if (bot.swingWait() <= 0) bot.attack(foe);
        } else if (Object.values(bot.entities).some(e => ARCHER.test(e.name) && e.position.distanceTo(bot.entity.position) < 14 && seen(bot, e)) && bot.health < 12) return 'shot at';
        await sleep(50);
    }
    return bot.interrupt_code ? 'interrupted' : 'timeout';
}

export async function fight(bot, range = 9) {
    const weapon = bestWeapon(bot);
    const armed = !!weapon && isWeapon(weapon.name);
    const first = threats(bot, range);
    if (!first.length && !raging(bot, 24).length) return 'none';
    const outmatched = () => {
        const near = threats(bot, range);
        const armor = armorPieces(bot);
        // 762 fights in one run ended walled in, at 11 health and with a sword in hand, against 539 won: with a weapon, fight on until it is
        // really going wrong. Walls take a few seconds to build, so not to the last heart either.
        // 6 was too late: live, the walls were never finished in time and 24% of fights ended in a run that failed (8% before)
        if (armed && canWin(bot, range)) return false;
        // it walled in at 20 health because there were three zombies: a count alone is only a reason when it is a real crowd
        if (armed) return bot.health <= (armor >= 3 ? 9 : 11) || near.filter(e => e.position.distanceTo(bot.entity.position) < 6).length > 5 + armor;
        return bot.health <= 9 + (wallCount(bot) >= 9 ? 3 : 0) || near.length > 1 || near[0]?.name !== 'zombie';
    };
    let backingOff = false, lastSwing = 0;
    const start = Date.now();
    const shooting = archerWatch(bot);
    let up = 0;
    const lower = () => { if (up || (shielded(bot) && bot.usingHeldItem)) bot.deactivateItem(); up = 0; };
    const st = {}; // the sword fight: who, since when, shield up or not
    let noPerch = 0;
    const stop = () => { bot.pvp.stop(); bot.pathfinder.setGoal(null); stand(bot); st.path = null; st.guard = false; lower(); };
    try {
        while (!bot.interrupt_code && Date.now() - start < 45000) {
            const archer = shielded(bot) ? shooting() : null;
            // something biting at arm's length is worse than the arrow, and no bow is held drawn for 2 seconds
            if (archer && (!up || Date.now() - up < 2000) && !threats(bot, 3).some(e => e.id !== archer.id)) {
                if (!up) { bot.pvp.forceStop(); bot.pathfinder.setGoal(null); st.path = null; st.guard = false; bot.clearControlStates(); }
                await bot.lookAt(archer.position.offset(0, archer.height * 0.8, 0), true);
                if (!up) { bot.activateItem(true); up = Date.now(); }
                await sleep(50);
                continue;
            }
            if (up) lower();
            if (raging(bot, 24).length && !threats(bot, 6).some(e => e.name === 'creeper') && !under(bot) && Date.now() > noPerch && (raging(bot, 24).length === 1 || clearToClimb(bot)) && canPerch(bot)) {
                stop();
                const how = await fightFromAbove(bot, 40000);
                if (how === 'won' && !threats(bot, range).length) return 'won';
                if (how !== 'won') { noPerch = Date.now() + 3000; if (bot.health < 13 && !clearToClimb(bot) && await holeUp(bot)) return 'holed up'; }
                await sleep(50);
                continue;
            }
            // nowhere to climb: eat first, with our eyes on it
            if (raging(bot, 16).length === 1 && bot.health < 14 && bot.food < 20 && canHeal(bot) && !under(bot) && threats(bot, 8).every(mc.angered)) { stop(); if (await eatUnderGlare(bot, 14)) continue; }
            const near = threats(bot, backingOff ? 12 : range);
            if (!near.length) return 'won';
            if (outmatched()) {
                stop();
                // a creeper next to us would blow the walls in: that one we do run from
                if (!near.some(e => e.name === 'creeper' && e.position.distanceTo(bot.entity.position) < 5) && await holeUp(bot)) return 'holed up';
                const away = await flee(bot);
                if (away) await eatIfHurt(bot);
                return away ? 'fled' : 'flee failed';
            }
            const creeper = near.find(e => e.name === 'creeper');
            if (creeper) {
                // one hit, then out of fuse range (it un-primes past 7 blocks), repeat. Never near water: too slow to get clear
                if (st.id) { stop(); st.id = null; }
                const d = creeper.position.distanceTo(bot.entity.position);
                const wet = bot.entity.isInWater || !!bot.findBlock({ matching: isWater, maxDistance: 3 });
                if (!armed || wet) { stop(); return (await flee(bot)) ? 'fled' : 'flee failed'; }
                if (d <= 3.6) {
                    if (bot.heldItem?.name !== weapon.name) await bot.equip(weapon, 'hand');
                    if (bot.swingWait() > 0) await sleep(bot.swingWait()); // the fuse is 1.5 s, a full hit is worth the half second
                    if (!bot.interrupt_code) {
                        await bot.lookAt(creeper.position.offset(0, creeper.height * 0.7, 0), true);
                        bot.attack(creeper);
                        lastSwing = Date.now();
                    }
                    backingOff = true;
                    if (!await dash(bot, creeper.position)) await flee(bot, 10, 3000);
                } else if (d >= 7) {
                    backingOff = false;
                } else if (backingOff && Date.now() - lastSwing < 4000) {
                    await dash(bot, creeper.position, 500);
                }
                // let it walk to us instead of chasing it into its own fuse range
            } else {
                backingOff = false;
                await duel(bot, near, armed ? weapon : null, st);
            }
            await sleep(50);
        }
        return bot.interrupt_code ? 'interrupted' : 'timeout';
    } finally { stop(); }
}

const SOFT = /^(dirt|grass_block|coarse_dirt|podzol|rooted_dirt|mycelium|moss_block|mud|sand|red_sand|gravel|clay|snow_block)$/;
const FILL = ['dirt', 'cobblestone', 'cobbled_deepslate', 'coarse_dirt', 'andesite', 'diorite', 'granite', 'tuff', 'netherrack', 'stone', 'mud', 'clay'];
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, z]) => new Vec3(x, 0, z));

const isFill = i => FILL.includes(i.name);

function findShaft(bot, reach = 9) {
    const carried = bot.inventory.items().some(isFill);
    const me = bot.entity.position.floored();
    const pick = bot.inventory.items().some(i => i.name.endsWith('_pickaxe'));
    const at = (x, y, z) => bot.blockAt(new Vec3(x, y, z));
    const diggable = b => isSolid(b) && b.diggable && (SOFT.test(b.name) || (pick && /stone|deepslate|andesite|diorite|granite|tuff|terracotta/.test(b.name)));
    const others = Object.values(bot.entities).filter(e => e !== bot.entity && e.type === 'player').map(e => e.position);
    let best = null;
    for (let dx = -reach; dx <= reach; dx++) for (let dz = -reach; dz <= reach; dz++) {
        const x = me.x + dx, z = me.z + dz;
        if (others.some(p => Math.hypot(p.x - x - 0.5, p.z - z - 0.5) < 2.5)) continue;
        for (let g = me.y + 2; g >= me.y - 10; g--) {
            if (!isSolid(at(x, g, z)) || isSolid(at(x, g + 1, z)) || isSolid(at(x, g + 2, z))) continue;
            if (isLiquid(at(x, g + 1, z))) break;
            const cells = [g, g - 1, g - 2];
            if (!cells.every(y => diggable(at(x, y, z))) || !isSolid(at(x, g - 3, z))) break;
            // the hole itself has to give us a lid: sand and gravel would fall on our head
            if (!carried && !cells.some(y => /dirt|grass_block|podzol|mud|clay/.test(at(x, y, z).name) || (pick && !SOFT.test(at(x, y, z).name)))) break;
            // every wall of the shaft must be solid: no water, lava or cave behind it
            if (!cells.every(y => SIDES.every(s => isSolid(at(x + s.x, y, z + s.z))))) break;
            const soft = cells.every(y => SOFT.test(at(x, y, z).name)) ? 0 : 4;
            const cost = Math.hypot(dx, dz) + Math.abs(g + 1 - me.y) * 1.5 + soft;
            if (!best || cost < best.cost) best = { x, g, z, cost };
            break;
        }
    }
    return best;
}

async function within(promise, ms) {
    let timer;
    try { return await Promise.race([promise.then(() => true, () => false), new Promise(r => { timer = setTimeout(() => r(false), ms); })]); }
    finally { clearTimeout(timer); }
}

// Three blocks down, one block on top. About 5 seconds in dirt with bare hands.
// Sand or gravel on our head: half a heart every half second. "Move away" can not work from inside a block: it moved 0 blocks, four
// times a second, until the bot was dead (solo_6, solo_19, solo_11). Step out where a side is open, else dig, and again when more falls.
export const headStuck = bot => {
    const b = bot.blockAt(bot.entity.position.offset(0, 1.62, 0)), s = b?.shapes?.[0];
    // afloat under a ceiling our eyes read as two centimeters inside the rock for as long as we float: only what falls can bury a swimmer
    if (b && bot.entity.isInWater && !/sand$|gravel|powder$/.test(b.name)) return null;
    return isSolid(b) && b.shapes.length === 1 && s[0] === 0 && s[1] === 0 && s[2] === 0 && s[3] === 1 && s[4] === 1 && s[5] === 1 && !/glass|leaves|ice$/.test(b.name) ? b : null;
};
export async function freeHead(bot, maxMs = 15000) {
    const start = Date.now();
    bot.pvp.stop(); bot.pathfinder.setGoal(null); bot.clearControlStates();
    while (Date.now() - start < maxMs && !bot.interrupt_code && bot.health > 0) {
        const stuck = headStuck(bot);
        if (!stuck) { await sleep(500); if (!headStuck(bot)) return true; continue; } // the next one may still be falling
        const feet = bot.entity.position.offset(0, 0.2, 0).floored();
        const open = p => { const b = bot.blockAt(p); return !!b && !isSolid(b) && !isLiquid(b) && !isHot(b); };
        const way = SIDES.map(s => feet.plus(s)).find(p => open(p) && open(p.offset(0, 1, 0)) && isSolid(bot.blockAt(p.offset(0, -1, 0))));
        if (way) {
            await bot.lookAt(way.offset(0.5, 1.62, 0.5), true);
            bot.setControlState('forward', true); for (let t = 0; t < 10 && headStuck(bot); t++) await sleep(50); await sleep(150); bot.clearControlStates();
            if (!headStuck(bot)) return true;
        }
        const block = headStuck(bot);
        if (!block) continue;
        try { await bot.tool.equipForBlock(block); } catch { /* bare hands then */ }
        try { await bot.dig(block, true); } catch { await sleep(50); }
    }
    return !headStuck(bot);
}

export async function digIn(bot) {
    // a beach has nothing within 9 blocks: look further inland before giving up
    const spot = findShaft(bot) || findShaft(bot, 30);
    if (!spot) return 'no safe spot to dig in';
    const { x, g, z } = spot;
    bot.pathfinder.setMovements(runMovements(bot));
    if (!await within(bot.pathfinder.goto(new pf.goals.GoalBlock(x, g + 1, z)), 20000)) {
        bot.pathfinder.setGoal(null);
        return 'could not reach the shelter spot';
    }
    for (let y = g; y > g - 3; y--) {
        if (bot.interrupt_code) return 'interrupted';
        const b = bot.blockAt(new Vec3(x, y, z));
        if (isSolid(b)) {
            await bot.tool.equipForBlock(b);
            await bot.dig(b, true);
        }
        for (let t = 0; t < 12 && bot.entity.position.y > y + 0.1; t++) await sleep(80);
    }
    for (let t = 0; t < 25 && !bot.inventory.items().some(isFill); t++) await sleep(150);
    for (let attempt = 0; attempt < 4; attempt++) {
        if (bot.interrupt_code) return 'interrupted';
        const lid = new Vec3(x, g, z);
        if (isSolid(bot.blockAt(lid))) return 'sealed';
        const fill = bot.inventory.items().find(i => FILL.includes(i.name));
        if (!fill) return 'dug in, nothing to seal with';
        const side = SIDES.find(s => isSolid(bot.blockAt(lid.plus(s))));
        if (!side) return 'dug in, no wall to seal against';
        try {
            await bot.equip(fill, 'hand');
            await bot.placeBlock(bot.blockAt(lid.plus(side)), side.scaled(-1));
        } catch { await sleep(250); }
    }
    return isSolid(bot.blockAt(new Vec3(x, g, z))) ? 'sealed' : 'dug in, could not seal';
}

const headIn = bot => {
    const h = bot.entity.position.offset(0, 1.62, 0).floored();
    // pressed up against a ceiling while afloat, the eyes read as inside the rock: every search from there found no way, two blocks from a ledge
    return bot.entity.isInWater && isSolid(bot.blockAt(h)) ? h.offset(0, -1, 0) : h;
};

// Seconds of being underwater we allow ourselves before heading for air. Timed here because bot.oxygenLevel stops
// updating after a respawn, and the old trigger slept through whole drownings. Under a ceiling there is no time to waste.
let wetSince = 0;
let noSwimUntil = 0, hpAtSwim = 20;
// flowing water fills only part of its block: solo_13 stood in a stream with full air and "swam" for 15 minutes
function headUnder(bot) {
    const h = headIn(bot), b = bot.blockAt(h);
    if (!isWater(b)) return false;
    const level = b.name === 'water' ? Number(b.getProperties?.().level ?? b.metadata ?? 0) : 0;
    const top = isWater(bot.blockAt(h.offset(0, 1, 0))) ? 1 : level >= 8 || level === 0 ? 8 / 9 : (8 - level) / 9;
    return bot.entity.position.y + 1.62 - h.y < top;
}
const isHot = b => !!b && /^(lava|fire|soul_fire)$/.test(b.name);

export const isBurning = bot => (Number(bot.entity?.metadata?.[0]) & 1) === 1 && !bot.entity.isInWater && !bot.entity.effects?.[bot.registry.effectsByName?.FireResistance?.id];
let dousedAt = 0;
export const canDouse = bot => Date.now() - dousedAt > 4000 && !/nether/.test(bot.game?.dimension ?? '') &&
    (bot.inventory.items().some(i => i.name === 'water_bucket') || !!bot.findBlock({ matching: isWater, maxDistance: 8 }));
// Put ourselves out: the bucket over our own feet and back in again, else a jump into water close by.
export async function douse(bot) {
    if (!canDouse(bot)) return false; // in the nether the water is gone the moment it is poured: solo_15 lost its bucket that way
    dousedAt = Date.now();
    const bucket = () => bot.inventory.items().find(i => i.name === 'water_bucket');
    if (bucket()) {
        const feet = bot.entity.position.floored();
        await bot.equip(bucket(), 'hand');
        await bot.look(bot.entity.yaw, -Math.PI / 2, true);
        await sleep(60);
        bot.activateItem();
        for (let t = 0; t < 12 && (isBurning(bot) || t < 4); t++) await sleep(100);
        for (let t = 0; t < 4 && !bucket() && bot.inventory.items().some(i => i.name === 'bucket'); t++) {
            await bot.equip(bot.inventory.items().find(i => i.name === 'bucket'), 'hand');
            await bot.lookAt(feet.offset(0.5, 0.5, 0.5), true);
            bot.activateItem();
            await sleep(350);
        }
        return !isBurning(bot);
    }
    const w = bot.findBlock({ matching: isWater, maxDistance: 8 });
    if (!w) return false;
    const m = new pf.Movements(bot);
    m.canDig = false;
    bot.pathfinder.setMovements(m);
    await within(bot.pathfinder.goto(new pf.goals.GoalNear(w.position.x, w.position.y, w.position.z, 0.5)).catch(() => {}), 5000);
    bot.pathfinder.setGoal(null);
    return !isBurning(bot);
}

// On a one-wide bridge or tower: a deadly drop on at least two sides.
export function onPerch(bot) {
    const p = bot.entity.position.offset(0, 0.2, 0).floored();
    let drops = 0;
    for (const s of SIDES) {
        let d = 0;
        while (d < 7 && !isSolid(bot.blockAt(p.plus(s).offset(0, -1 - d, 0))) && !isWater(bot.blockAt(p.plus(s).offset(0, -1 - d, 0)))) d++;
        if (d >= 6 && !isSolid(bot.blockAt(p.plus(s)))) drops++;
    }
    return drops >= 2;
}

// Cut off on what is left of a bridge or on the floor of last night's shelter, too high for the path finder to drop from: jump where the water is deep and wide enough.
// True when he did. A step that is only left out for a minute is tried again first.
export async function leavePerch(bot) {
    const me = bot.entity.position.offset(0, 0.2, 0).floored(), free = p => !isSolid(bot.blockAt(p)) && !isSolid(bot.blockAt(p.offset(0, 1, 0)));
    if (bot.entity.isInWater || !isSolid(bot.blockAt(me.offset(0, -1, 0)))) return false;
    // every spot he can walk to: a handful, or he is not cut off. Walled in for the night that is only his own, with no way over the edge
    const spots = [me];
    for (let i = 0; i < spots.length; i++) for (const s of SIDES) for (const y of [0, 1, -1]) {
        const p = spots[i].plus(s).offset(0, y, 0);
        if (free(p) && isSolid(bot.blockAt(p.offset(0, -1, 0))) && !spots.some(q => q.equals(p))) spots.push(p);
        if (spots.length > 60) return false;
    }
    const pool = (from, s) => { // from the edge straight down into water, three deep and with water all around
        const p = from.plus(s);
        if (isSolid(bot.blockAt(p)) || isSolid(bot.blockAt(p.offset(0, 1, 0)))) return false;
        for (let d = 1; d <= 40; d++) {
            const q = p.offset(0, -d, 0), b = bot.blockAt(q);
            if (!isWater(b)) { if (!b || isSolid(b) || b.name === 'lava') return false; continue; }
            for (let x = -1; x <= 1; x++) for (let z = -1; z <= 1; z++) for (let y = 0; y <= 2; y++) if (!isWater(bot.blockAt(q.offset(x, -y, z)))) return false;
            return true;
        }
        return false;
    };
    const edge = spots.find(p => SIDES.some(s => pool(p, s))), side = edge && SIDES.find(s => pool(edge, s));
    if (!side) return false;
    bot.pathfinder.failedMoves?.clear(); // the dear question last: up to two seconds of searching
    if (bot.pathfinder.getPathTo(new pf.Movements(bot), new pf.goals.GoalInvert(new pf.goals.GoalNear(me.x, me.y, me.z, 12)), 2000).status !== 'noPath') return false;
    console.log(`cut off at ${me}: jumping into the water from ${edge}`);
    bot.pathfinder.setGoal(null);
    bot.clearControlStates();
    if (!edge.equals(me)) {
        bot.pathfinder.setMovements(new pf.Movements(bot));
        if (!await within(bot.pathfinder.goto(new pf.goals.GoalBlock(edge.x, edge.y, edge.z)), 8000)) { bot.pathfinder.setGoal(null); return false; }
    }
    await bot.lookAt(edge.plus(side).offset(0.5, 1.6, 0.5), true);
    bot.setControlState('forward', true); // walking, not sprinting: he lands right beside the block
    for (let t = 0; t < 40 && bot.entity.position.y > edge.y - 0.5; t++) await sleep(50);
    bot.clearControlStates();
    for (let t = 0; t < 80 && !bot.entity.isInWater; t++) await sleep(50);
    await swimToLedge(bot);
    return true;
}

// Walk to ground with no lava or fire within two blocks. Getting out was not enough: solo_3 cooled off in a stream that kept
// pushing it back over the edge, 36 times in two minutes, until its diamond armor and the bot were gone.
export async function leaveHot(bot) {
    const near = p => { for (let x = -2; x <= 2; x++) for (let z = -2; z <= 2; z++) for (let y = -1; y <= 1; y++) if (isHot(bot.blockAt(p.offset(x, y, z)))) return true; return false; };
    if (!near(bot.entity.position.floored())) return true;
    const goal = new pf.goals.Goal(), from = bot.entity.position.clone();
    goal.heuristic = () => 0;
    goal.hasChanged = () => false;
    goal.isEnd = n => { const p = new Vec3(Math.floor(n.x), Math.floor(n.y), Math.floor(n.z)); return !isWater(bot.blockAt(p)) && isSolid(bot.blockAt(p.offset(0, -1, 0))) && !near(p); };
    for (const dig of [false, true]) {
        const m = new pf.Movements(bot);
        m.canDig = dig; m.allowParkour = false;
        bot.pathfinder.setMovements(m);
        await within(bot.pathfinder.goto(goal).catch(() => {}), 10000);
        bot.pathfinder.setGoal(null);
        if (bot.interrupt_code || !near(bot.entity.position.floored())) break;
    }
    return bot.entity.position.distanceTo(from) > 1;
}

// Out of lava by the shortest way, steering by hand. The path finder has no move up out of a liquid, so every
// plan failed at once and bots burned with everything they carried.
export async function leaveLava(bot, maxMs = 8000) {
    bot.pvp.stop();
    bot.pathfinder.setGoal(null);
    const start = Date.now(), open = p => { const b = bot.blockAt(p); return !!b && !isSolid(b); };
    const id = p => `${p.x},${p.y},${p.z}`;
    const ok = p => open(p) && open(p.offset(0, 1, 0)) && !isHot(bot.blockAt(p)) && !isHot(bot.blockAt(p.offset(0, 1, 0))) &&
        (isWater(bot.blockAt(p)) || (isSolid(bot.blockAt(p.offset(0, -1, 0))) && bot.blockAt(p.offset(0, -1, 0)).name !== 'magma_block'));
    const search = () => {
        const s = bot.entity.position.floored(), seen = new Map([[id(s), null]]), queue = [s];
        while (queue.length && seen.size < 3000) {
            const p = queue.shift();
            if (p !== s && ok(p)) { const path = []; for (let c = p; c; c = seen.get(id(c))) path.unshift(c); return path; }
            for (const m of [...SIDES, ...SIDES.map(v => v.offset(0, 1, 0)), new Vec3(0, 1, 0)]) {
                const n = p.plus(m);
                if (seen.has(id(n)) || !open(n) || !open(n.offset(0, 1, 0)) || (m.y && !open(p.offset(0, 2, 0)))) continue;
                if (m.y === 1 && !isLiquid(bot.blockAt(p)) && !isSolid(bot.blockAt(p.offset(0, -1, 0)))) continue;
                seen.set(id(n), p); queue.push(n);
            }
        }
        return null;
    };
    try {
        while (Date.now() - start < maxMs && !bot.interrupt_code) {
            const here = bot.entity.position;
            if (!isHot(bot.blockAt(here)) && !bot.entity.isInLava && (bot.entity.onGround || bot.entity.isInWater)) break;
            const path = search();
            const next = path?.find(p => p.x !== Math.floor(here.x) || p.z !== Math.floor(here.z));
            if (next) await bot.lookAt(new Vec3(next.x + 0.5, here.y + 1.62, next.z + 0.5), true);
            bot.setControlState('forward', !!next);
            bot.setControlState('jump', true);
            await sleep(50);
        }
    } finally { bot.clearControlStates(); }
    return !bot.entity.isInLava;
}
export function needsAir(bot) {
    const h = headIn(bot);
    if (!headUnder(bot)) { wetSince = 0; return false; }
    // the last swim went nowhere and cost nothing: let the bot work, unless it really starts to drown
    if (Date.now() < noSwimUntil && bot.health >= hpAtSwim) return false;
    if (!wetSince) wetSince = Date.now();
    // on its way somewhere with more than half its breath left: a 5 block swim was cut off after 1 s, forever
    if (bot.pathfinder.isMoving() && Date.now() - wetSince < 7000 && (bot.oxygenLevel ?? 20) > 9) return false;
    let up = h;
    for (let i = 0; i < 12 && isWater(bot.blockAt(up)); i++) up = up.offset(0, 1, 0);
    const roofed = !isAir(bot.blockAt(up));
    return Date.now() - wetSince > (roofed ? 1200 : 5000);
}

// Swim the shortest real path through water to a spot with air. Jumping alone drowned bots under cave ceilings.
// Out of the water and onto a dry ledge, ducking under rock if that is the way. The path finder cannot dive: a bot that
// respawned in a flooded cave drowned there 18 times, two blocks from a ledge.
export async function swimToLedge(bot, maxMs = 40000) {
    const start = Date.now();
    while (Date.now() - start < maxMs && !bot.interrupt_code) {
        if (!bot.entity.isInWater && bot.entity.onGround) return true;
        if (!await swimToAir(bot, 12000, true)) { if (!ledgeAt(bot, headIn(bot))) return false; }
        const h = headIn(bot), side = ledgeAt(bot, h);
        if (!side) continue;
        const to = h.plus(side).offset(0.5, 0, 0.5);
        for (let i = 0; i < 60 && !bot.interrupt_code; i++) {
            await bot.lookAt(to.offset(0, 1.6, 0), true);
            bot.setControlState('jump', bot.entity.isInWater); bot.setControlState('forward', true);
            await sleep(50);
            const p = bot.entity.position; // well onto it: on the edge, the next step fell back in
            if (bot.entity.onGround && !bot.entity.isInWater && Math.hypot(p.x - to.x, p.z - to.z) < 0.3) break;
        }
        bot.clearControlStates();
        await sleep(200);
    }
    return !bot.entity.isInWater;
}

// No ledge anywhere: dig one into the wall at the water line, by hand if need be. solo_19 floated at the bottom of a hole for ten hours with
// "no dry spot here" as the only answer.
export async function digLedge(bot, maxMs = 280000) {
    const start = Date.now(), at = p => bot.blockAt(p), up = new Vec3(0, 1, 0), down = new Vec3(0, -1, 0), id = p => `${p}`;
    const no = why => { console.log(`no ledge to dig: ${why}`); return false; };
    if (headUnder(bot) && !await swimToAir(bot, 12000)) return no('head under water and no air in reach');
    // every bit of this water's surface within six blocks
    bot.clearControlStates(); await sleep(400);
    let s = headIn(bot);
    if (isSolid(at(s))) s = s.plus(down); // pressed up against the ceiling
    const cells = [s], seen = new Set([id(s)]);
    const surface = c => isAir(at(c)) && isWater(at(c.plus(down)));
    if (!surface(s)) return no(`${at(s)?.name} at the head ${s}, ${at(s.plus(down))?.name} below it`);
    for (let i = 0; i < cells.length; i++) for (const v of SIDES) { const n = cells[i].plus(v); if (!seen.has(id(n)) && surface(n) && n.distanceTo(s) <= 6) { seen.add(id(n)); cells.push(n); } }
    const safe = c => at(c).diggable && !/chest|spawner|bed$/.test(at(c).name) && [up, ...SIDES].every(v => !isLiquid(at(c.plus(v)))) && !/^(sand|red_sand|gravel)$/.test(at(c.plus(up))?.name);
    const tool = b => bot.pathfinder.bestHarvestTool(b)?.type ?? null;
    const spots = cells.flatMap(c => SIDES.map(v => ({ c, v, dig: [c.plus(up), c.plus(v).plus(up), c.plus(v)].filter(p => isSolid(at(p))) })))
        .filter(o => isSolid(at(o.c.plus(o.v).plus(down))) && o.dig.every(safe))
        .map(o => ({ ...o, cost: o.dig.reduce((n, p) => n + at(p).digTime(tool(at(p)), false, false, false, [], {}), 0) + 500 * o.c.distanceTo(s) })).sort((a, b) => a.cost - b.cost);
    if (!spots.length) return no(cells.map(c => `${c}: ${SIDES.map(v => [down, new Vec3(0, 0, 0), up].map(o => at(c.plus(v).plus(o))?.name).join('/')).join(' ')} above ${at(c.plus(up))?.name}`).join(' | '));
    const { c, dig } = spots[0], mid = c.offset(0.5, 0, 0.5), digTime = bot.digTime;
    bot.modes?.pause('unstuck'); // a block of deepslate takes over a minute by hand, floating
    // mineflayer takes wet feet for a head under water, which is five times slower still: the server only looks at the head
    bot.digTime = b => b.digTime(bot.heldItem?.type ?? null, false, headUnder(bot), !bot.entity.onGround, bot.heldItem?.enchants ?? [], bot.entity.effects);
    const hold = async () => {
        for (let t = 0; t < 100 && !bot.interrupt_code && Math.hypot(bot.entity.position.x - mid.x, bot.entity.position.z - mid.z) > 0.25; t++) {
            await bot.lookAt(mid.offset(0, 0.6, 0), true);
            bot.setControlState('forward', true); bot.setControlState('jump', true); await sleep(50);
        }
        bot.setControlState('forward', false);
    };
    try {
        await hold();
        // something to stand on: digging while afloat takes five times as long
        const stone = bot.inventory.items().find(i => WALL.test(i.name) || /^(gravel|sand)$/.test(i.name));
        const bed = c.offset(0, -3, 0);
        if (stone && isWater(at(c.offset(0, -2, 0))) && isSolid(at(bed))) {
            await bot.equip(stone, 'hand').catch(() => {});
            bot.setControlState('jump', true);
            for (let t = 0; t < 12 && !isSolid(at(c.offset(0, -2, 0))) && !bot.interrupt_code; t++) { await Promise.race([bot.placeBlock(at(bed), up).catch(() => {}), sleep(900)]); await sleep(150); }
        }
        for (const p of dig) for (let t = 0; t < 4 && isSolid(at(p)) && !bot.interrupt_code && bot.health > 0 && Date.now() - start < maxMs; t++) {
            await hold();
            const stands = isSolid(at(c.offset(0, -2, 0)));
            bot.setControlState('jump', !stands);
            if (stands) for (let k = 0; k < 20 && !bot.entity.onGround; k++) await sleep(50);
            await bot.tool.equipForBlock(at(p)).catch(() => {});
            try { await bot.dig(at(p), true); } catch { await sleep(200); }
        }
    } finally { bot.digTime = digTime; bot.clearControlStates(); bot.modes?.unpause('unstuck'); }
    console.log(`dug a ledge at ${c}: ${dig.map(p => at(p)?.name)}, cut ${!!bot.interrupt_code}, ${Math.round((Date.now() - start) / 1000)} s`);
    return !bot.interrupt_code && await swimToLedge(bot, 12000);
}

// with the head in cell h (air) and the body in the water below it: the side with a bank level with the water
function ledgeAt(bot, h) {
    const at = p => bot.blockAt(p);
    if (!isAir(at(h)) || !isWater(at(h.offset(0, -1, 0))) || isSolid(at(h.offset(0, 1, 0)))) return null;
    return SIDES.find(v => isSolid(at(h.plus(v).offset(0, -1, 0))) && isAir(at(h.plus(v))) && isAir(at(h.plus(v).offset(0, 1, 0)))) ?? null;
}

export async function swimToAir(bot, maxMs = 14000, ledge = false) {
    bot.pvp.stop();
    bot.pathfinder.setGoal(null);
    const start = Date.now(), from = bot.entity.position.clone(), hp = bot.health;
    const head = () => headIn(bot);
    const passable = b => isAir(b) || isWater(b);
    const fits = p => passable(bot.blockAt(p)) && !isSolid(bot.blockAt(p.offset(0, -1, 0)));
    // furthest square on the path we can swim to in a straight line: following it square by square was too slow
    const aim = path => {
        const h = path[0];
        let best = path[Math.min(1, path.length - 1)];
        for (let k = 2; k < Math.min(path.length, 14); k++) {
            const t = path[k];
            if (t.y < h.y) break;
            const n = Math.ceil(Math.hypot(t.x - h.x, t.z - h.z) * 3);
            let clear = true;
            for (let i = 1; i <= n && clear; i++) clear = fits(new Vec3(Math.round(h.x + (t.x - h.x) * i / n), h.y, Math.round(h.z + (t.z - h.z) * i / n)));
            if (clear) best = t;
        }
        return best;
    };
    let dryAt = 0;
    const search = () => {
        // straight up first, sideways next, down last: spreading evenly ran out of steps in a lake and gave up with the surface in view
        const s = head(), id = p => `${p.x},${p.y},${p.z}`;
        const seen = new Map([[id(s), null]]), todo = [[s]];
        const moves = [[new Vec3(0, 1, 0), 0], ...SIDES.map(v => [v, 1]), [new Vec3(0, -1, 0), 2]];
        for (let f = 0; f < todo.length && seen.size < 6000; f++) for (const p of todo[f] ?? []) {
            if (ledge ? ledgeAt(bot, p) : isAir(bot.blockAt(p))) {
                const path = [];
                for (let c = p; c; c = seen.get(id(c))) path.unshift(c);
                return path;
            }
            for (const [m, extra] of moves) {
                const n = p.plus(m);
                if (seen.has(id(n))) continue;
                const b = bot.blockAt(n);
                if ((ledge ? isWater(b) || (isAir(b) && isWater(bot.blockAt(n.offset(0, -1, 0)))) : passable(b)) && (m.y || fits(n))) { seen.set(id(n), p); (todo[f + extra] ??= []).push(n); }
            }
        }
        return null;
    };
    try {
        while (Date.now() - start < maxMs) {
            if (bot.interrupt_code) return false;
            if (ledge && ledgeAt(bot, head())) return true;
            if (!ledge && !headUnder(bot)) {
                // stay up for a few breaths before going back to work
                if (!dryAt) dryAt = Date.now();
                if (Date.now() - dryAt > 3000) return true;
                bot.setControlState('forward', false);
                bot.setControlState('jump', bot.entity.isInWater);
                await sleep(100);
                continue;
            }
            dryAt = 0;
            const path = search();
            if (!path && ledge) return false;
            if (!path) {
                // sealed in by rock: dig up
                bot.setControlState('jump', true);
                const roof = bot.blockAt(head().offset(0, 1, 0));
                if (isSolid(roof)) { await bot.tool.equipForBlock(roof); await within(bot.dig(roof, true), 8000); }
                else await sleep(200);
                continue;
            }
            const next = aim(path);
            const h = head();
            const at = bot.entity.position;
            // off centre under a one-wide shaft it bumped the rim for 14 s with the air a block above
            const rim = next.y > h.y && Math.hypot(at.x - next.x - 0.5, at.z - next.z - 0.5) > 0.2;
            // a low gap: sink until the whole body fits under its roof, then go forward at that depth. Touching the rim
            // too early makes the game hop the bot up again, forever.
            const over = next.y < h.y ? path.slice(0, 5).find(p => p.x !== h.x || p.z !== h.z) : null;
            const to = over ?? next, step = path[1] ?? next;
            const low = path.slice(1, 3).some(p => p.y === h.y && isSolid(bot.blockAt(new Vec3(p.x, h.y + 1, p.z))));
            const tall = (over || low) && at.y + 1.8 > (over ?? h).y + 0.99;
            // not lined up with the opening: slide to the middle of the column first or the corner holds it
            const askew = step.y === h.y && (step.x === h.x ? Math.abs(at.x - h.x - 0.5) > 0.2 && SIDES.some(v => v.x && isSolid(bot.blockAt(step.plus(v)))) :
                Math.abs(at.z - h.z - 0.5) > 0.2 && SIDES.some(v => v.z && isSolid(bot.blockAt(step.plus(v)))));
            const flat = rim || askew || to.x !== h.x || to.z !== h.z;
            const aimAt = askew ? (step.x === h.x ? [h.x + 0.5, at.z] : [at.x, h.z + 0.5]) : [to.x + 0.5, to.z + 0.5];
            if (flat) await bot.lookAt(new Vec3(aimAt[0], at.y + 1.62, aimAt[1]), true);
            bot.setControlState('forward', flat && (askew || !tall));
            // air up AND to the side of a low roof: pressing up held it against the rock, where it was too tall to go sideways
            bot.setControlState('jump', low && flat ? at.y + 1.62 - h.y < 0.35 : next.y >= h.y);
            await sleep(100);
        }
        if (bot.entity.position.distanceTo(from) < 1 && bot.health >= hp) { noSwimUntil = Date.now() + 60000; hpAtSwim = bot.health; }
        return false;
    } finally { bot.clearControlStates(); }
}

// Commands that walk an unarmored bot into the night. Told no, with what to do instead.
const OUTSIDE = new Set(['!travel', '!goToSurface', '!searchForEntity', '!goToRememberedPlace', '!goToPlayer', '!followPlayer', '!attack']);
const SURFACE_BLOCKS = /log|wood|leaves|sapling|flower|grass|wool|wheat|sand|pumpkin|melon/;
const TOUGH = /enderman|blaze|witch|ravager|piglin_brute|warden|ghast|vindicator|evoker/;
// full iron did not save the bots that went hunting endermen at half health
export function fightVeto(bot, name, args = []) {
    const mob = String(args[0] ?? '');
    if ((name !== '!attack' && name !== '!searchForEntity') || !(TOUGH.test(mob) || /skeleton|zombie|spider|creeper|drowned|husk|stray/.test(mob))) return null;
    const need = TOUGH.test(mob) ? 17 : 12;
    if (bot.health >= need) return null;
    return `BLOCKED: ${Math.round(bot.health)} health is too low to pick a fight with a ${mob} (needs ${need}). ${bot.food >= 18 ? 'Wait with !stay(60), you are healing.' : 'You only heal at hunger 18 or more: eat, or get food from animals or a village first.'}`;
}
export function nightVeto(bot, name, args = []) {
    if (!nightLocked(bot)) return null;
    const up = name === '!goToCoordinates' && Number(args[1]) > bot.entity.position.y + 4;
    const surface = (name === '!collectBlocks' || name === '!searchForBlock') && SURFACE_BLOCKS.test(String(args[0]));
    if (!OUTSIDE.has(name) && !up && !surface) return null;
    return `BLOCKED: ${name} would take you outside at night without a sword, or badly hurt, which is how most bots died. ${nightAdvice(bot)}`;
}

function nightAdvice(bot) {
    const mins = Math.ceil((23400 - bot.time.timeOfDay) / 1200);
    if (!bot.inventory.items().some(i => i.name.endsWith('_pickaxe')))
        return `About ${mins} min until morning and you have no pickaxe: wait with !stay(60). In the morning get wood first; no trees in sight means !travel.`;
    if (!bot.inventory.items().some(i => /^(stone|iron|diamond|netherite)_(sword|axe)$/.test(i.name))) return 'Craft a stone_sword (2 cobblestone, 1 stick) and you can go out at once, night or not.';
    return `You are hurt: eat and heal to 12 health, then go out, night or not. Until then (${mins} min of night left): !branchMine(3) digs down and mines stone, coal and iron safely, ` +
        `!smeltItem, or !craftRecipe for a sword, shield and iron armor.`;
}

// Loot chests: opened ones are remembered across restarts, and chests the bot placed itself are not loot.
let chestBook = null;
const chestFile = bot => `./bots/${bot.username}/chests.json`;
function chests(bot) {
    if (!chestBook) try { chestBook = JSON.parse(fs.readFileSync(chestFile(bot), 'utf8')); } catch { chestBook = {}; }
    return chestBook;
}
const chestKey = (bot, p) => `${bot.game.dimension} ${p.x},${p.y},${p.z}`;
export function markChest(bot, pos, state) {
    for (const p of [pos, ...SIDES.map(s => pos.plus(s)).filter(q => bot.blockAt(q)?.name === 'chest')]) chests(bot)[chestKey(bot, p)] = state; // a double chest is two blocks
    try { fs.writeFileSync(chestFile(bot), JSON.stringify(chestBook)); } catch { /* no folder yet */ }
}
export const chestState = (bot, pos) => chests(bot)[chestKey(bot, pos)];
export function unopenedChests(bot, reach) {
    if (Array.isArray(settings.team)) return []; // in a team the chests nearby are the team's own
    // in a mineshaft the chests sit in minecarts, which are not blocks: bots walked right past those
    const carts = Object.values(bot.entities).filter(e => e.name === 'chest_minecart' && e.position.distanceTo(bot.entity.position) <= reach).map(e => e.position.floored());
    return [...bot.findBlocks({ matching: bot.registry.blocksByName.chest.id, maxDistance: reach, count: 12 }), ...carts]
        .filter(p => !['opened', 'own', 'unreachable'].includes(chestState(bot, p)) && !theirChest(bot, p));
}
// blocks the best pickaxe in the bag can still break
export function pickUses(bot) {
    return bot.inventory.items().filter(i => i.name.endsWith('_pickaxe') && !/^(wooden|golden)/.test(i.name)).reduce((n, i) => n + i.maxDurability - i.durabilityUsed, 0);
}
const walkMisses = {};
// a walk that failed: stop advertising the chests it was headed for (walking past one later still loots it)
export function missedWalk(bot, target) {
    for (const p of unopenedChests(bot, 64)) if (p.distanceTo(target) <= 16) walkMisses[chestKey(bot, p)] = (walkMisses[chestKey(bot, p)] || 0) + 1;
}
function lootContext(bot) {
    try {
        const pick = bot.inventory.items().some(i => i.name.endsWith('_pickaxe')), y = bot.entity.position.y;
        // a chest deep in the rock is out of reach without a pickaxe: one bot spent its whole day trying to walk to it
        const list = unopenedChests(bot, 64).filter(p => (walkMisses[chestKey(bot, p)] || 0) < 3 && (pick || Math.abs(p.y - y) < 10)).slice(0, 4);
        return list.length ? `\nUNOPENED LOOT CHESTS nearby (they often hold gold, armor, food, obsidian): ${list.map(p => `(${p.x}, ${p.y}, ${p.z})`).join(' ')}. Get within 16 blocks with !goToCoordinates and you will loot them automatically.` : '';
    } catch { return ''; }
}

export function survivalContext(agent) {
    return (agent.bot?.entity ? coachContext(agent.bot) + lootContext(agent.bot) : '') + nightContext(agent);
}
function nightContext(agent) {
    if (!agent.bot?.time) return '';
    // told only about nights, bots kept "waiting for dawn" through whole days
    if (!isNight(agent.bot)) return `\nDAY: it is daytime now, safe to go out. Night comes in about ${Math.max(1, Math.round((13000 - (agent.bot.time.timeOfDay % 23400)) / 1200))} min.`;
    if (nothingToLose(agent.bot)) return '\nNIGHT, but your bag is empty, so you have nothing to lose: do not wait. Get logs, then a wooden and a stone pickaxe.';
    return nightLocked(agent.bot) ? `\nNIGHT: you have no real gear. ${nightAdvice(agent.bot)}` : '\nNIGHT, but you have a sword and armor: keep working. Do not wait for morning. Endermen are out now, and you need their pearls.';
}

// Minecraft only heals at 18+ hunger, but auto-eat waits for 14: hurt bots sat at 3 health with food in hand.
// The panic room: wall ourselves in where we stand, eat, heal, then go back to work. Running never worked: endermen are
// faster than us, skeletons shoot runners in the back, and whole sets of iron and diamond armor were lost that way.
const WALL = /^(cobblestone|cobbled_deepslate|stone|deepslate|andesite|diorite|granite|tuff|netherrack|blackstone|basalt|sandstone|red_sandstone|.*terracotta|.*_planks|dirt|coarse_dirt|mud|clay)$/;
const wallBlock = bot => bot.inventory.items().filter(i => WALL.test(i.name)).sort((a, b) => b.count - a.count)[0];
const wallCount = bot => bot.inventory.items().filter(i => WALL.test(i.name)).reduce((n, i) => n + i.count, 0);
const ROOMS = [...SIDES, new Vec3(0, 1, 0), new Vec3(0, -1, 0)];

export async function wallIn(bot, maxMs = 7000) {
    if (wallCount(bot) < 5 || bot.entity.isInWater || bot.entity.isInLava) return false;
    bot.pvp.stop();
    bot.pathfinder.setGoal(null);
    const start = Date.now(), v = (x, y, z) => new Vec3(x, y, z);
    const taken = p => Object.values(bot.entities).some(e => e !== bot.entity && !['item', 'arrow', 'experience_orb', 'orb'].includes(e.name) && e.position &&
        Math.abs(e.position.x - p.x - 0.5) < 0.5 + (e.width || 0.6) / 2 && Math.abs(e.position.z - p.z - 0.5) < 0.5 + (e.width || 0.6) / 2 &&
        e.position.y < p.y + 1 && e.position.y + (e.height || 1.8) > p.y);
    const put = async p => {
        if (taken(p)) return false; // the server refuses it, and waiting for that answer cost more health than anything else
        const side = ROOMS.find(s => { const b = bot.blockAt(p.plus(s)); return isSolid(b) && !/chest|table|furnace|door|barrel/.test(b.name); });
        const item = wallBlock(bot);
        if (!side || !item) return false;
        if (bot.heldItem?.name !== item.name) await bot.equip(item, 'hand');
        await within(bot.placeBlock(bot.blockAt(p.plus(side)), side.scaled(-1)), 250);
        return isSolid(bot.blockAt(p));
    };
    const middle = async c => { // off centre, our own body blocks the walls
        for (let t = 0; t < 10; t++) {
            const dx = c.x + 0.5 - bot.entity.position.x, dz = c.z + 0.5 - bot.entity.position.z;
            if (Math.abs(dx) < 0.19 && Math.abs(dz) < 0.19) break;
            await bot.lookAt(v(c.x + 0.5, bot.entity.position.y + 1.2, c.z + 0.5), true);
            bot.setControlState('sneak', true); bot.setControlState('forward', true);
            await sleep(50);
        }
        bot.clearControlStates();
    };
    let c = null;
    while (Date.now() - start < maxMs && bot.health > 0) {
        const here = bot.entity.position.offset(0, 0.2, 0).floored();
        if (c && here.distanceTo(c) > 8) return false; // died and came back somewhere else
        if (!c || here.x !== c.x || here.z !== c.z || here.y !== c.y) { // first time, or knocked out of the half-built room
            for (let t = 0; t < 8 && !bot.entity.onGround; t++) await sleep(50);
            c = bot.entity.position.offset(0, 0.2, 0).floored();
            await middle(c);
        }
        const roof = c.offset(0, 2, 0);
        const left = [...SIDES.map(s => c.plus(s)), ...SIDES.map(s => c.plus(s).offset(0, 1, 0)), roof].filter(p => !isSolid(bot.blockAt(p)));
        if (!left.length) return true;
        // the side a mob comes from first, the roof last
        const mob = threats(bot, 10)[0]?.position ?? bot.entity.position;
        left.sort((a, b) => (a.y === roof.y) - (b.y === roof.y) || a.distanceTo(mob) - b.distanceTo(mob));
        // a roof needs one block to hang from, a wall over a drop needs one below it
        const helpers = left.length === 1 && left[0].y === roof.y ? SIDES.map(s => roof.plus(s)) : left.map(p => p.offset(0, -1, 0));
        let placed = false;
        const t0 = Date.now();
        for (const p of [...left, ...helpers]) {
            if (isSolid(bot.blockAt(p))) continue;
            if (Date.now() - t0 > 500) break; // refused twice: look again, things moved
            try { if (await put(p)) { placed = true; break; } } catch { /* nothing to build against yet */ }
        }
        if (placed) continue;
        // something is standing in the gap: knock it back
        const near = threats(bot, 3.5)[0], weapon = bestWeapon(bot);
        if (near) {
            if (weapon && bot.heldItem?.name !== weapon.name) await bot.equip(weapon, 'hand');
            await bot.lookAt(near.position.offset(0, near.height * 0.7, 0), true);
            bot.attack(near);
            await sleep(120);
        } else await sleep(80);
    }
    return false;
}

// Wall in, then eat and heal. Comes out by itself: the path finder digs through our own wall.
// fire: the hits come from blazes outside, not from something walled in with us. Anywhere else an early hit means an enderman or zombie is inside: leave.
// Who can heal behind walls. Walls are still the best way out for who can not: hurt and hungry, 9% of 721 were dead a minute after walling in,
// against 27% of 344 who got away running and 49% of 333 who did not. v1.5.15 took them away for 20 minutes and deaths more than doubled.
export const canHeal = bot => bot.food >= 18 || bot.inventory.items().some(i => bot.registry.foodsByName[i.name] && !/rotten|spider|poison|pufferfish|suspicious|chorus|^chicken$/.test(i.name));

export async function holeUp(bot, maxMs = 100000, fire = false) {
    bot.modes?.pause('unstuck'); // sitting still is the point
    // the "I'm dying" reflex used to stop this halfway and start the same walls over, with the arrows still coming in
    bot.walling = Date.now();
    try { if (!await wallIn(bot)) return false; } finally { bot.walling = 0; }
    const start = Date.now();
    let hp = bot.health, lastGain = Date.now();
    while (Date.now() - start < maxMs && bot.health < 19) {
        if (bot.interrupt_code || bot.health <= 0) return true;
        await eatToHeal(bot, 20);
        if (bot.health > hp) lastGain = Date.now();
        // burning and the last hit in the air still count down after the walls are up: only give up when it goes on
        else if (bot.health < hp - 0.5 && !(fire && Date.now() - start < 7000)) return false; // something still reaches us
        hp = bot.health;
        if (fire && bot.food < 20 && bot.health > 0 && !bot.targetDigBlock) await eatToHeal(bot, 20.1);
        // too hungry to heal: leave once nothing is waiting outside
        if (Date.now() - lastGain > 12000 && (!threats(bot, 12).length || Date.now() - lastGain > 45000)) break;
        await sleep(400);
    }
    return true;
}

export async function eatToHeal(bot, below = 16) {
    if (bot.health >= below || bot.health <= 0 || bot.food >= 20 || bot.targetDigBlock || bot.currentWindow || bot.climbing || bot.autoEat?.isEating) return false;
    const foods = bot.registry.foodsByName;
    const food = bot.inventory.items().filter(i => foods[i.name] && !/rotten|spider|poison|pufferfish|suspicious|chorus|golden|^chicken$/.test(i.name))
        .sort((a, b) => foods[b.name].foodPoints - foods[a.name].foodPoints)[0];
    if (!food) return false;
    try { await bot.equip(food, 'hand'); await bot.consume(); return true; } catch { return false; }
}

// What a bot may throw away when its bags are nearly full: [pattern, how many to keep].
const KEEP = [
    [/_sapling$|tulip$|wildflowers|dandelion|poppy|cornflower|allium|azure_bluet|oxeye_daisy|sunflower|lilac|peony|rose_bush|leaf_litter|bush$|short_grass|fern$|petals$|rotten_flesh|spider_eye|poisonous_potato|_button$|_pressure_plate$|_carpet$/, 0],
    // solo_3 could not craft a pickaxe: 36 slots full of this
    [/^bamboo$|rail$|^lapis_lazuli$|^redstone$|^gunpowder$|^phantom_membrane$|^armadillo_scute$|^name_tag$|egg$|horse_armor$|^music_disc|^glow_ink_sac$|^pointed_dripstone$|^sugar$|^paper$|^rabbit_hide$|^cactus$|^kelp$|^sugar_cane$|^vine$|^glow_lichen$/, 0],
    [/_wool$/, 3], [/^crafting_table$|^furnace$|^flint_and_steel$/, 1],
    [/^(granite|diorite|andesite|tuff|calcite|gravel|sand|red_sand|sandstone|clay_ball|lever)$/, 0],
    [/^flint$/, 1], // a flint and steel lights the portal
    [/^(dirt|coarse_dirt|cobbled_deepslate|netherrack)$/, 32],
    [/^cobblestone$/, 64],
    [/_(wall|slab|stairs)$/, 0],
    [/seeds$/, 0], [/^(bone|feather|ink_sac)$/, 0], [/^leather$/, 8],
];
const TOOL = /^(wooden|stone|golden|iron|diamond|netherite)_(sword|pickaxe|axe|shovel|hoe)$/;

export function junkList(bot) {
    const counts = {};
    for (const i of bot.inventory.items()) counts[i.name] = (counts[i.name] || 0) + i.count;
    const junk = [];
    for (const [name, n] of Object.entries(counts)) {
        const rule = KEEP.find(([re]) => re.test(name));
        if (rule && n > rule[1]) junk.push([name, n - rule[1]]);
        const tool = name.match(TOOL);
        if (tool) {
            // keep the best tier of each tool (two pickaxes), drop worse ones and copies
            const better = Object.keys(counts).some(o => o.match(TOOL)?.[2] === tool[2] && tierOf(o) > tierOf(name));
            // the spare stone pickaxe was buried as junk the moment there was an iron one, and then the iron one broke
            const keep = tool[2] === 'pickaxe' ? (!better ? 2 : /^(stone|iron)/.test(name) && pickUses(bot) < 400 ? 1 : 0) : better ? 0 : 1;
            if (n > keep) junk.push([name, n - keep]);
        }
    }
    return junk;
}
export const isJunkItem = name => KEEP.some(([re, keep]) => keep === 0 && re.test(name || ''));

const EARTH = /^(stone|cobblestone|dirt|grass_block|coarse_dirt|rooted_dirt|podzol|mycelium|mud|clay|sand|red_sand|gravel|sandstone|red_sandstone|granite|diorite|andesite|tuff|calcite|deepslate|cobbled_deepslate|netherrack|basalt|blackstone|soul_soil|end_stone|moss_block|snow_block|\w*terracotta|(mossy_|cracked_)?stone_bricks|(polished_|smooth_)?(stone|granite|diorite|andesite|deepslate|blackstone)|deepslate_(bricks|tiles)|nether_bricks|end_stone_bricks)$/;

// where junk was buried: the pick-up reflex dug up what tidy_bags had just buried
const pits = [];
export const isBuried = e => pits.some(p => Math.abs(e.position.x - p.x - 0.5) < 1.3 && Math.abs(e.position.z - p.z - 0.5) < 1.3 && e.position.y < p.y - 0.3 && e.position.y > p.y - 8);

// a neighbor column the bot can dig two deep from where it stands, open ones first
function pitSide(bot) {
    const p = bot.entity.position.floored(), at = (s, dy) => bot.blockAt(p.plus(s).offset(0, dy, 0));
    const ok = s => {
        const dig = [1, 0, -1, -2].map(dy => at(s, dy)).filter(isSolid);
        return isSolid(bot.blockAt(p.offset(0, -1, 0))) && isSolid(at(s, -1)) && isSolid(at(s, -2)) && dig.every(b => EARTH.test(b.name))
            && [1, 0, -1, -2, -3].every(dy => !isLiquid(at(s, dy))) && [-1, -2].every(dy => SIDES.every(q => !isLiquid(at(s.plus(q), dy))))
            && !at(s, 2)?.name.match(/sand$|gravel/) && dig.reduce((ms, b) => ms + bot.digTime(b), 0) < 12000;
    };
    const solid = s => [0, 1].filter(dy => isSolid(at(s, dy))).length;
    return SIDES.filter(ok).sort((a, b) => solid(a) - solid(b))[0] || null;
}

// Items thrown on the ground come straight back: the game returns them after 2 s if the bot is still near, and in a tunnel it
// always is (solo_20 threw out the same 400 cobblestone every minute). So dig a hole, throw them in and put a lid on.
// things: [[item name, count]]. Returns what went in, or null when there is nowhere to dig (then nothing is thrown).
export async function bury(bot, things) {
    const side = bot.entity.onGround && pitSide(bot);
    if (!side) return null;
    const p = bot.entity.position.floored(), pit = p.plus(side), buried = [];
    bot.pathfinder.setGoal(null);
    bot.setControlState('sneak', true); // never walk into the hole
    try {
        for (const dy of [1, 0, -1, -2]) {
            const b = bot.blockAt(pit.offset(0, dy, 0));
            if (!isSolid(b)) continue;
            if (bot.interrupt_code) return null;
            await bot.tool.equipForBlock(b);
            await bot.dig(b, true);
        }
        // pick the throw angle that comes down in the middle of the hole
        const from = bot.entity.position, dx = pit.x + 0.5 - from.x, dz = pit.z + 0.5 - from.z, dist = Math.hypot(dx, dz);
        let best = null;
        for (let a = 0.2; a < 1.5; a += 0.05) {
            let x = 0, y = 1.32, vx = 0.3 * Math.cos(a), vy = 0.1 - 0.3 * Math.sin(a);
            while (y > 0) { vy -= 0.04; x += vx; y += vy; vx *= 0.98; vy *= 0.98; }
            if (!best || Math.abs(x - dist) < best.miss) best = { a, miss: Math.abs(x - dist) };
        }
        await bot.look(Math.atan2(-dx, -dz), -best.a, true);
        await sleep(150);
        pits.push(pit); if (pits.length > 30) pits.shift();
        for (const [name, n] of things) {
            if (bot.interrupt_code) break;
            const have = bot.inventory.items().filter(i => i.name === name).reduce((c, i) => c + i.count, 0);
            const lids = bot.inventory.items().filter(isFill).reduce((c, i) => c + i.count, 0);
            const count = Math.min(n, have, FILL.includes(name) ? lids - 1 : have); // keep one block for the lid
            if (count < 1) continue;
            try { await bot.toss(bot.registry.itemsByName[name].id, null, count); buried.push([name, count]); } catch { /* moved meanwhile */ }
        }
        await sleep(700);
        for (let t = 0; t < 4 && !isSolid(bot.blockAt(pit.offset(0, -1, 0))); t++) {
            const fill = bot.inventory.items().find(isFill);
            if (!fill) break;
            try {
                await bot.equip(fill, 'hand');
                await bot.placeBlock(bot.blockAt(p.offset(0, -1, 0)), side);
            } catch { await sleep(250); }
        }
        return buried;
    } finally { bot.setControlState('sneak', false); }
}

export async function dropJunk(bot) {
    return (await bury(bot, junkList(bot)))?.map(([name, n]) => `${n} ${name}`) ?? null;
}
