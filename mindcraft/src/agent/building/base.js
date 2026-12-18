// Looking after a base: he decides what it needs next, builds it, says so, and starts over, until he is told to stop.
// An order from a player always goes first; when that is done and it has been quiet for a bit, he goes back to work.
import fs from 'fs';
import path from 'path';
import Vec3 from 'vec3';
import settings from '../settings.js';
import * as skills from '../library/skills.js';
import * as world from '../library/world.js';
import pf from 'mineflayer-pathfinder';
import { armorPieces, dropJunk, isGeared, isNight, leavePerch, markChest, unopenedChests, wallIn } from '../survival.js';
import { isMine, placedByMe } from '../claims.js';
import { expand, unreachable } from './design.js';
import { frontDoor } from './details.js';
import { layout, missingItems } from './build.js';
import { bake, fence, findField, tend } from './farm.js';
import { buried, nearby, supply, workOut } from './gather.js';
import { ready, STAGES, stageOf } from './stages.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const QUIET = 15000; // how long after an order or a job before he picks up his own work again
const file = agent => path.join('bots', agent.name, 'base.json');
const buildingFile = (agent, name) => path.join('bots', agent.name, 'buildings', `${name}.json`);
const save = agent => fs.writeFileSync(file(agent), JSON.stringify(agent.base, null, 1));
const read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

export const heartOf = agent => (agent.base?.on ? new Vec3(...agent.base.heart) : null);

export function keepBase(agent, wish, build, design) {
    const bot = agent.bot, old = agent.base || read(file(agent));
    if (old) {
        agent.base = { ...old, on: true };
        if (wish && !old.wishes.includes(wish)) agent.base.wishes.push(wish);
    } else {
        // next to whoever asked, when they are close
        const asker = Object.values(bot.players).map(p => p.entity).find(e => e && e !== bot.entity && e.position.distanceTo(bot.entity.position) < 40);
        const p = (asker || bot.entity).position.floored();
        agent.base = { on: true, heart: [p.x, p.y, p.z], wishes: wish ? [wish] : [], done: [], failed: [], now: null, tries: 0 };
    }
    save(agent);
    agent.keepers = { build, design };
    agent.baseContext = () => describe(agent);
    agent.memory_bank?.rememberPlace('base', ...agent.base.heart);
    if (!agent.baseLoop) { agent.baseLoop = true; loop(agent).catch(e => console.error('base loop:', e)).finally(() => { agent.baseLoop = false; }); }
    return 'The base is yours to look after now. You choose what to build next by yourself and go on until a player says stop. No further command is needed.';
}

// after a restart he goes on where he was
// everything he built or laid out himself, finished or not: the rest of the world is not his to take down (claims.js)
export function ownBoxes(agent) {
    const dir = path.join('bots', agent.name, 'buildings'), f = agent.base?.field;
    const list = (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter(n => n.endsWith('.json')).map(n => read(path.join(dir, n))).filter(b => b?.origin).map(b => { const e = expand(b.design), o = new Vec3(...b.origin); return { min: o, max: o.offset(e.width, 30, e.depth) }; });
    if (f?.w) list.push({ min: new Vec3(f.x0 - 1, f.y - 1, f.z0 - 1), max: new Vec3(f.x0 + f.w + 1, f.y + 3, f.z0 + f.d + 1) });
    return list;
}

export function resumeBase(agent, build, design) {
    if (read(file(agent))?.on) keepBase(agent, '', build, design);
}

// what the side of him that talks to players has to know about the place
function describe(agent) {
    const b = agent.base, at = n => read(buildingFile(agent, n))?.origin?.join(' ') || '?';
    if (!b) return '';
    return `\nYOUR BASE, which you built yourself, is at ${b.heart.join(' ')}, ${Math.round(agent.bot.entity.position.distanceTo(new Vec3(...b.heart)))} blocks from you. Standing: ${b.done.map(d => `${d.title} at ${at(d.name)}`).join('; ') || 'nothing yet'}${b.field?.sown ? `; a wheat field at ${b.field.x0} ${b.field.y} ${b.field.z0}` : ''}.` +
        `${b.on ? ` ${b.now ? `You are working on: ${b.now.title}. ` : ''}You go back to that by yourself after every order.` : ' You stopped working on it.'} !putInChest and !checkStorage walk you home by themselves.\n`;
}

export function leaveBase(agent) {
    if (!agent.base?.on) return;
    agent.base.on = false;
    save(agent);
}

const solid = b => !!b && b.boundingBox === 'block', isDoor = b => /_door$/.test(b?.name || '');
// how far the base and he himself have come: that decides how big he thinks
export const stage = agent => STAGES[stageOf({ done: agent.base.done.length, field: agent.base.field, ready: ready(agent.bot, armorPieces(agent.bot), isGeared(agent.bot)) })];
// what stands well enough to live in, the nearest first
function houses(agent) {
    const dir = path.join('bots', agent.name, 'buildings'), me = agent.bot.entity.position;
    return (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter(f => f.endsWith('.json')).map(f => read(path.join(dir, f)))
        .filter(b => b?.origin && (b.finished || b.share > 0.7)).map(b => { const e = expand(b.design); return { o: new Vec3(...b.origin), w: e.width, d: e.depth }; })
        .filter(h => h.o.distanceTo(me) < 400).sort((a, b) => a.o.distanceTo(me) - b.o.distanceTo(me));
}

async function walkTo(bot, goal, ms = 40000) {
    const m = new pf.Movements(bot);
    Object.assign(m, { canDig: false, canOpenDoors: true, allow1by1towers: false, scafoldingBlocks: [] }); // never through his own wall
    bot.pathfinder.setMovements(m);
    const ok = await Promise.race([bot.pathfinder.goto(goal).then(() => true, () => false), sleep(ms).then(() => false)]);
    if (!ok) bot.pathfinder.setGoal(null);
    return ok;
}

// the sun is low and home is a walk away: time to pack up, like anyone without armor would
export function shouldHeadHome(agent) {
    const bot = agent.bot, heart = heartOf(agent), t = bot.time.timeOfDay;
    if (!heart || agent.onOrder || t < 10800 || t >= 12500 || isGeared(bot) || !String(bot.game.dimension).includes('overworld')) return false;
    const d = bot.entity.position.distanceTo(heart);
    return d > 40 && d < 400 && t > 12400 - d * 7 && houses(agent).length > 0; // about 4 blocks a second, with time to spare
}

// in legs of 40 blocks: the path finder gives up on a long way in one piece. Around an obstacle when a leg does not work out
export async function goHome(bot, p) {
    let bend = 0;
    await leavePerch(bot);
    // straight home went into the side of a hill, the pickaxe broke in there, and he scratched at the rock by hand with 212 logs on him: over the top is faster
    const surface = async () => {
        console.log(`way home: up out of the ground first, from ${bot.entity.position.floored()}`);
        if (!bot.inventory.items().some(i => i.name.endsWith('_pickaxe'))) await supply(bot, { stone_pickaxe: 1 }, { say: t => console.log(t) }).catch(e => console.log(`pickaxe: ${e.message}`));
        if (!bot.interrupt_code) await Promise.race([skills.goToSurface(bot), sleep(150000)]);
    };
    let climbs = 0;
    for (let t = 0; t < 24 && bot.entity.position.distanceTo(p) > 20 && !bot.interrupt_code; t++) {
        if (buried(bot) && climbs < 4 && (bot.entity.position.y < p.y - 12 || bot.entity.position.distanceTo(p) > 40)) { climbs++; await surface(); if (bot.interrupt_code) break; }
        const me = bot.entity.position, d = Math.hypot(p.x - me.x, p.z - me.z), a = Math.atan2(p.z - me.z, p.x - me.x) + bend, leg = Math.min(40, d);
        const goal = d <= 40 && !bend ? new pf.goals.GoalNear(p.x, p.y, p.z, 12) : new pf.goals.GoalNearXZ(me.x + Math.cos(a) * leg, me.z + Math.sin(a) * leg, 5);
        bot.pathfinder.setMovements(new pf.Movements(bot));
        const me0 = me.clone(), t0 = Date.now(), why = await Promise.race([bot.pathfinder.goto(goal).then(() => 'ok', e => e.message), sleep(25000).then(() => 'slow')]);
        bot.pathfinder.setGoal(null);
        // the goal of a fight that just ended counts as reached: wait it out and ask again
        if (why === 'ok' && Date.now() - t0 < 1000 && bot.entity.position.distanceTo(me0) < 2) { bot.pvp?.stop(); await sleep(800); continue; }
        console.log(`way home: ${Math.round(d)} to go, bend ${bend.toFixed(1)}, ${why.slice(0, 80)} in ${Math.round((Date.now() - t0) / 1000)} s, now at ${bot.entity.position.floored()} on ${bot.blockAt(bot.entity.position.offset(0, -0.5, 0))?.name}`);
        if (why !== 'ok' && bot.entity.isInWater && bot.entity.position.distanceTo(me0) < 2 && !bot.interrupt_code) { console.log('way home: out of this water first'); await Promise.race([skills.goToSurface(bot).catch(e => console.log(`up: ${e.message}`)), sleep(150000)]); continue; }
        bend = d - Math.hypot(p.x - bot.entity.position.x, p.z - bot.entity.position.z) > 6 ? 0 : bend > 0 ? -bend : 0.7 - bend; // left, right, further left
        if (Math.abs(bend) > 2.2) break;
    }
    return bot.entity.position.distanceTo(p) <= 24;
}

// A creeper at the castle door, and his things lay there for the five minutes the game gives: he walked past them to chop a first log
export async function fetchDrop(agent) {
    const bot = agent.bot, fell = agent.base?.on && agent.base.fell;
    if (!fell) return;
    const p = new Vec3(...fell.at), left = () => 285000 - (Date.now() - fell.t);
    if (fell.dim !== bot.game.dimension || left() < bot.entity.position.distanceTo(p) * 250) { agent.base.fell = null; return; }
    console.log(`back for my things at ${p}, ${Math.round(left() / 1000)} s left`);
    const near = () => world.getNearbyEntities(bot, 10).some(e => e.name === 'item');
    for (let t = 0; t < 6 && left() > 0 && bot.entity.position.distanceTo(p) > 4 && !bot.interrupt_code; t++) await Promise.race([skills.goToPosition(bot, p.x, p.y, p.z, 2).catch(() => {}), sleep(Math.min(45000, Math.max(1000, left())))]);
    if (bot.interrupt_code) return; // a fight on the way: the next go picks this up again
    for (let t = 0; t < 4 && near() && !bot.interrupt_code; t++) await skills.pickupNearbyItems(bot);
    if (bot.interrupt_code) return;
    agent.base.fell = null;
    console.log(`things back: ${bot.inventory.items().length} stacks`);
}

// Bread for the road. The field filled a chest with 24 loaves while he fought a whole night at 8 health, too hungry to heal, with none on him
export async function packFood(agent) {
    const bot = agent.bot, heart = heartOf(agent), foods = bot.registry.foodsByName;
    const loaves = () => bot.inventory.items().filter(i => foods[i.name] && !/rotten|spider|poison|pufferfish|suspicious|chorus|golden|^chicken$/.test(i.name)).reduce((n, i) => n + i.count, 0);
    if (!heart || bot.game.gameMode !== 'survival' || loaves() >= 6 || Date.now() - (agent.packedAt || 0) < 8 * 60000) return;
    const hurt = bot.health < 12 && bot.food < 18 && !loaves();
    if (bot.entity.position.distanceTo(heart) > 60 && !hurt) return;
    if (bot.entity.position.distanceTo(heart) > 24) await goHome(bot, heart);
    const chests = bot.findBlocks({ matching: b => /^(chest|barrel)$/.test(b.name), point: heart, maxDistance: 40, count: 60 }).filter(p => isMine(bot, p));
    const larder = agent.base.larder, me = bot.entity.position.clone(), far = p => (larder && p.equals(new Vec3(...larder)) ? -1 : p.distanceTo(me));
    for (const p of chests.sort((a, b) => far(a) - far(b)).slice(0, 10)) {
        if (bot.interrupt_code) return;
        try {
            if (bot.entity.position.distanceTo(p) > 3) await walkTo(bot, new pf.goals.GoalNear(p.x, p.y, p.z, 2), 20000);
            const box = await Promise.race([bot.openContainer(bot.blockAt(p)), sleep(5000)]);
            if (!box) continue;
            const bread = box.containerItems().filter(i => i.name === 'bread'), want = 16 - loaves();
            let left = want;
            for (const i of bread) { if (left <= 0) break; const n = Math.min(left, i.count); await box.withdraw(i.type, null, n); left -= n; }
            await box.close();
            if (!bread.length) continue;
            agent.base.larder = [p.x, p.y, p.z];
            save(agent);
            console.log(`packed ${want - left} bread`);
            if (left <= want - 4) break;
        } catch (e) { console.log(`bread in ${p}: ${e.message}`); }
    }
    agent.packedAt = Date.now();
}

// The third fight in three minutes on the same spot: there is a spawner, or it is just a bad place. Walk away and stay away
export async function leaveTrouble(agent) {
    const bot = agent.bot, heart = heartOf(agent), here = bot.entity.position.clone();
    if (!heart) return;
    const fights = agent.fights = (agent.fights || []).filter(f => Date.now() - f.t < 180000 && f.p.distanceTo(here) < 24);
    fights.push({ t: Date.now(), p: here });
    if (fights.length < 3 || here.distanceTo(heart) < 30 || bot.interrupt_code) return;
    agent.fights = [];
    (bot.avoid ??= []).push(here);
    for (const p of unopenedChests(bot, 32)) markChest(bot, p, 'unreachable');
    console.log(`trouble at ${here.floored()}: leaving it alone from now on`);
    if (isGeared(bot) && bot.health >= 14) return; // in iron and hardly scratched: somewhere else will do, 170 blocks home and back for three zombies will not
    bot.chat('Too many monsters here, I am out.');
    await goHome(bot, heart);
}

// The rooms of a house: spots to stand with a roof above, and whether walls and doors close them off from outside
function rooms(bot, h) {
    const at = p => bot.blockAt(p), key = p => `${p.x},${p.y},${p.z}`, spots = [];
    const stand = p => solid(at(p.offset(0, -1, 0))) && !/barrel|chest|table|furnace|bed$|fence|wall$/.test(at(p.offset(0, -1, 0)).name) && !isDoor(at(p)) && !solid(at(p)) && !solid(at(p.offset(0, 1, 0))) && [2, 3, 4, 5, 6].some(y => solid(at(p.offset(0, y, 0))));
    for (let x = 0; x < h.w; x++) for (let z = 0; z < h.d; z++) for (let y = 0; y <= 2; y++) { const p = h.o.offset(x, y, z); if (stand(p)) spots.push(p); }
    const tight = new Map(); // key -> closed off?
    for (const s of spots) {
        if (tight.has(key(s))) continue;
        const seen = new Map([[key(s), s]]), todo = [s];
        let closed = true;
        while (todo.length && closed) {
            const p = todo.pop();
            for (const [x, y, z] of [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]]) {
                const q = p.offset(x, y, z), b = at(q);
                if (seen.has(key(q)) || solid(b) || isDoor(b)) continue;
                if (!b || q.x < h.o.x || q.z < h.o.z || q.x >= h.o.x + h.w || q.z >= h.o.z + h.d || q.y > h.o.y + 16 || seen.size > 1500) { closed = false; break; }
                seen.set(key(q), q); todo.push(q);
            }
        }
        for (const k of seen.keys()) if (!tight.get(k)) tight.set(k, closed);
    }
    return spots.map(p => ({ p, closed: tight.get(key(p)) }));
}

async function shutDoors(bot, h) {
    const open = bot.findBlocks({ matching: b => isDoor(b) && b.getProperties().open && b.getProperties().half === 'lower', maxDistance: 5, count: 4 })
        .filter(p => p.x >= h.o.x - 1 && p.z >= h.o.z - 1 && p.x <= h.o.x + h.w && p.z <= h.o.z + h.d);
    for (const p of open) try { await bot.lookAt(p.offset(0.5, 0.5, 0.5), true); await bot.activateBlock(bot.blockAt(p)); await sleep(300); } catch (e) { console.log(`door: ${e.message}`); }
}

// Where to spend the night without gear: in bed, else indoors with the door shut, else between blocks stacked around
// himself, which he takes down again in the morning. False when none of it works: then he still digs a hole.
export async function shelter(agent) {
    const bot = agent.bot, stopped = () => bot.interrupt_code, report = t => { console.log(`night: ${t}`); skills.log(bot, `Night: ${t}.`); };
    if (!heartOf(agent) || !String(bot.game.dimension).includes('overworld')) return false;
    const morning = async () => { bot.modes.pause('unstuck'); while ((isNight(bot) || bot.time.timeOfDay > 10800 && bot.time.timeOfDay < 12600) && !stopped() && !agent.onOrder) await sleep(500); return true; }; // small jobs for a player can be done indoors
    for (const h of houses(agent).slice(0, 3)) {
        const mid = h.o.offset(h.w >> 1, 1, h.d >> 1);
        if (bot.entity.position.distanceTo(mid) > 24) { const there = await goHome(bot, mid); if (stopped()) return true; if (!there) { console.log(`night: could not get home, ${Math.round(bot.entity.position.distanceTo(mid))} blocks short`); break; } }
        const all = rooms(bot, h), door = bot.findBlocks({ matching: isDoor, point: mid, maxDistance: 20, count: 8 });
        const near = p => Math.min(9, ...door.map(d => d.distanceTo(p)));
        // out of the doorway, but close enough to shut it behind him
        all.sort((a, b) => b.closed - a.closed || Math.abs(near(a.p) - 2.5) - Math.abs(near(b.p) - 2.5));
        for (const { p, closed } of all.slice(0, 3)) {
            if (stopped()) return true;
            if (!await walkTo(bot, new pf.goals.GoalBlock(p.x, p.y, p.z))) continue;
            await shutDoors(bot, h);
            try { if (await skills.goToBed(bot)) { report('slept in my bed'); return true; } } catch (e) { console.log(`no sleep: ${e.message}`); }
            if (closed) { report('indoors with the door shut'); return await morning(); }
            if (await walled(bot, morning)) { report('indoors, behind a few extra blocks'); return true; }
        }
    }
    if (stopped()) return true;
    if (await walled(bot, morning)) { report('between blocks stacked around me'); return true; }
    return stopped();
}

// building goes on by itself after every interruption, but not out into the dark
export async function waitForLight(agent) {
    const bot = agent.bot;
    while (agent.base?.on && isNight(bot) && !isGeared(bot) && !bot.interrupt_code) { if (!await shelter(agent)) return; await sleep(1000); }
}

async function walled(bot, morning) {
    const around = () => { const c = bot.entity.position.offset(0, 0.2, 0).floored(), m = new Map(); for (let x = -2; x <= 2; x++) for (let y = -1; y <= 3; y++) for (let z = -2; z <= 2; z++) { const p = c.offset(x, y, z); m.set(`${p.x},${p.y},${p.z}`, { p, name: bot.blockAt(p)?.name, solid: solid(bot.blockAt(p)) }); } return m; };
        // not in the water, and with enough in hand for four sides and a roof
    if (bot.entity.isInWater) {
        const shore = bot.findBlocks({ matching: b => /^(grass_block|dirt|sand|gravel|stone|coarse_dirt)$/.test(b.name), maxDistance: 32, count: 400 }).find(p => [1, 2].every(y => /^(air|cave_air|short_grass|tall_grass|leaf_litter)$/.test(bot.blockAt(p.offset(0, y, 0))?.name || '')));
        if (shore) await walkTo(bot, new pf.goals.GoalBlock(shore.x, shore.y + 1, shore.z), 25000);
    }
    const blocks = () => bot.inventory.items().filter(i => /^(cobblestone|cobbled_deepslate|stone|dirt|andesite|diorite|granite|.*_planks)$/.test(i.name)).reduce((n, i) => n + i.count, 0);
    if (blocks() < 10) await Promise.race([skills.collectBlock(bot, 'dirt', 10 - blocks()).catch(() => {}), sleep(25000)]);
    const before = around(), ok = await wallIn(bot, 20000);
    if (!ok) console.log(`night: could not box myself in, ${blocks()} blocks in hand, in water ${!!bot.entity.isInWater}, health ${bot.health}, at ${bot.entity.position.floored()}`);
    if (ok) await morning();
    if (bot.interrupt_code) return ok;
    // his own blocks come along again, from the top down
    const mine = [...around()].filter(([k, b]) => b.solid && before.has(k) && !before.get(k).solid).map(([, b]) => b.p).sort((a, b) => b.y - a.y);
    for (const p of mine) { if (bot.interrupt_code) break; try { const b = bot.blockAt(p); if (solid(b)) { await bot.tool.equipForBlock(b); await bot.dig(b, true); } } catch { /* out of reach by now */ } }
    if (mine.length) await skills.pickupNearbyItems(bot);
    return ok;
}

async function loop(agent) {
    const bot = agent.bot;
    let busy = Date.now();
    while (agent.base?.on) {
        await sleep(2000);
        if (agent.onOrder || agent.actions.executing || agent.actions.resume_func || agent.drawing || bot.isSleeping || agent.self_prompter.isActive()) { busy = Date.now(); continue; }
        // before the field, before anything: what he dropped is gone after five minutes
        if (agent.base.fell) { await agent.actions.runAction('action:fetchDrop', () => fetchDrop(agent), { timeout: 6 }); await sleep(500); continue; }
        if (Date.now() - Math.max(busy, agent.lastHeard || 0) < (agent.base.done.length || agent.lastHeard > busy ? QUIET : 3000)) continue;
        busy = Date.now();
        const b = agent.base;
        if (b.now) {
            const { name } = b.now, saved = read(buildingFile(agent, name));
            // all but a bed or a pane: live in it, and look for the last bits again after the next job
            // a big one takes many loads: as long as it grows, he is not failing at it
            if (saved?.share > (b.now.share || 0) + 0.03) { b.now.share = saved.share; b.tries = Math.min(b.tries, 1); }
            const nearly = !saved?.finished && (saved?.bedOnly && b.tries >= 1 || saved?.share > (b.now.part ? 0.98 : 0.95) && b.tries >= 2);
            if (b.now.part && !saved?.finished && await tendField(agent)) continue; // it runs over days, and he has to eat
            if (nearly) (b.todo ??= []).push(name);
            if (saved?.finished || nearly || b.tries >= 6) {
                const ok = saved?.finished || nearly;
                (ok ? b.done : b.failed).push(b.now);
                if (ok) bot.chat(`The ${b.now.title} is ${nearly ? 'nearly ' : ''}done, at ${saved.origin.join(' ')}.`);
                else bot.chat(`I can't get the ${b.now.title} finished, leaving it for now.`);
                console.log(`base: ${name} ${ok ? nearly ? 'nearly done' : 'done' : 'given up'}, ${b.done.length} standing`);
                Object.assign(b, { now: null, tries: 0, tidied: false });
                save(agent);
                if (ok && b.done.length > 1) { try { await agent.actions.runAction('action:layPath', () => layPath(agent, name), { timeout: 6 }); } catch (e) { console.log(`path: ${e.message}`); } }
                // the bits that were left over before
                const left = (b.todo || []).find(n => n !== name);
                if (left && b.on) {
                    bot.notFound?.clear();
                    console.log(`base: back to ${left} for the last bits`);
                    await agent.keepers.build(agent, left);
                    if (read(buildingFile(agent, left))?.finished) { b.todo = b.todo.filter(n => n !== left); save(agent); }
                }
                continue;
            }
            // a creeper took his iron halfway up the castle. In rags he hides from every night and dies on the long trips: armor first, the walls can wait
            if (isGeared(bot)) b.rearms = 0;
            else if (b.now.part && !isNight(bot) && (b.rearms || 0) < 3) {
                b.rearms = (b.rearms || 0) + 1;
                save(agent);
                console.log(`base: iron on again before ${name}, trip ${b.rearms}`);
                await agent.actions.runAction('action:armUp', () => armUp(agent, true), { timeout: 30 });
                continue;
            }
            b.tries++;
            save(agent);
            console.log(`base: building ${name}, go ${b.tries}`);
            await agent.keepers.build(agent, name);
            continue;
        }
        if (!b.tidied && b.done.length && !isNight(bot)) {
            let ok = false;
            await agent.actions.runAction('action:tidyYard', async () => { ok = await tidy(agent); }, { timeout: 7 });
            b.tidied = ok || (b.tidyTries = (b.tidyTries || 0) + 1) >= 4;
            if (b.tidied) b.tidyTries = 0;
            save(agent);
            continue;
        }
        if (await tendField(agent)) continue;
        b.fieldTries = 0;
        // nothing left between him and the big things but iron: one trip for it between two projects
        if (stage(agent).level === 2 && b.done.length >= STAGES[3].from && !isNight(bot)) {
            const dig = b.armedAt !== b.done.length && bot.time.timeOfDay < 7000, had = ironOn(bot);
            if (dig || canForge(bot) && agent.forged !== had) {
                // a full bag ended the first trip after 14 seconds, and it counted as made: only one he came back from by himself does
                let ok = false;
                agent.forged = had; // the same iron is not tried twice
                await agent.actions.runAction('action:armUp', async () => { ok = await armUp(agent, dig); }, { timeout: 30 });
                if (ironOn(bot) > had) b.armTries = 0; // a zombie in the cave cut it short, but it is going well
                if (dig && (ok || (b.armTries = (b.armTries || 0) + 1) >= 4)) Object.assign(b, { armedAt: b.done.length, armTries: 0 });
                save(agent);
                continue;
            }
        }
        const now = stage(agent);
        if (now.level > (b.level || 1)) { b.level = now.level; save(agent); console.log(`base: stage ${now.level}`); bot.chat(now.cheer); }
        const next = await choose(agent);
        if (!next || !agent.base.on) continue;
        bot.chat(`${next.why} So next: ${next.title}.`.slice(0, 220));
        let answer = await agent.keepers.design(agent, next.name, next.what, now), price = null;
        console.log(`base: ${answer}`);
        for (let t = 0; t < 2 && /^Designed/.test(answer) && !(price = cost(agent, next.name, now)).fair && b.on; t++) {
            console.log(`base: too expensive, ${price.total} to gather: ${JSON.stringify(price.dig)}`);
            if (t) break;
            bot.chat(`That would take ${price.total} blocks of digging. Drawing it smaller.`);
            answer = await agent.keepers.design(agent, next.name, `${next.what} ${now.smaller}`, now);
        }
        if (/^Designed/.test(answer) && price?.fair) Object.assign(b, { now: now.part && price.total > now.part ? { ...next, part: now.part } : next, tries: 0 });
        else b.failed.push(next);
        save(agent);
    }
}

// The spot in front of a building's door, and whichever way it faces
function doorstep(agent, name) {
    const { design, origin } = read(buildingFile(agent, name)), d = frontDoor(design, unreachable(design, false).reached);
    if (!d) return null;
    const [dx, dz] = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] }[d.facing];
    return new Vec3(origin[0] + d.x + dx * 2, origin[1], origin[2] + d.z + dz * 2);
}

// a round over the field: laid out once there is a house, then every eight minutes. True when he went
async function tendField(agent) {
    const b = agent.base;
    if (!b.done.length || b.field?.none || isNight(agent.bot) || Date.now() - (b.field?.last || 0) <= 8 * 60000 || (b.fieldTries || 0) >= 5) return false;
    const before = b.field?.last;
    await agent.actions.runAction('action:farmWork', () => farmWork(agent), { timeout: 12 });
    b.fieldTries = b.field?.last === before ? (b.fieldTries || 0) + 1 : 0;
    save(agent);
    return true;
}

const GEAR = { iron_chestplate: 8, iron_sword: 2, shield: 1, iron_leggings: 7, iron_helmet: 5, iron_boots: 4, iron_pickaxe: 3 }; // what keeps him alive first
const ironOn = bot => { const c = world.getInventoryCounts(bot); return (c.raw_iron || 0) + (c.iron_ingot || 0); };
const unarmed = bot => Object.keys(GEAR).filter(n => !bot.inventory.slots.some(s => s && (s.name === n || s.name === n.replace('iron', 'diamond'))));
const canForge = bot => unarmed(bot).some(n => GEAR[n] <= ironOn(bot));

// Iron for a full set, a sword and a pickaxe: long trips for a big building are where a bot in rags gets killed.
// What he has is made and worn first: he walked around with 18 raw iron in his bag and no armor. True when nothing cut it short
async function armUp(agent, dig) {
    const bot = agent.bot, keep = houses(agent).map(h => ({ min: h.o, max: h.o.offset(h.w, 16, h.d) })), how = { wood: agent.base.wood || nearby(bot).wood, keep, say: t => console.log(t) };
    const forge = async () => {
        for (const piece of unarmed(bot)) {
            if (bot.interrupt_code) return;
            if (GEAR[piece] > ironOn(bot)) continue;
            await supply(bot, { [piece]: 1 }, how);
            const item = bot.inventory.items().find(i => i.name === piece), slot = { shield: 'off-hand', chestplate: 'torso', leggings: 'legs', helmet: 'head', boots: 'feet' }[piece.split('_').pop()];
            if (item && slot) try { await bot.equip(item, slot); } catch (e) { console.log(`wearing ${piece}: ${e.message}`); }
        }
    };
    await forge();
    const short = unarmed(bot).reduce((n, p) => n + GEAR[p], 0);
    if (dig && short && !bot.interrupt_code) {
        bot.chat('Before I start on anything big I want iron on me. Going mining.');
        bot.notFound?.delete('raw_iron');
        if (bot.inventory.emptySlotCount() < 12) await dropJunk(bot); // room for what he digs
        if (!bot.interrupt_code && !bot.inventory.items().some(i => /(iron|diamond)_pickaxe$/.test(i.name))) await supply(bot, { stone_pickaxe: 3 }, how);
        if (!bot.interrupt_code) await supply(bot, { raw_iron: short }, how);
        await forge();
    }
    if (bot.interrupt_code) return false;
    console.log(`base: armed, still without ${unarmed(bot).join(', ') || 'nothing'}`);
    return true;
}

// a nightfall in the middle of the smelting sent him back to the walls in nothing but a chestplate, with 18 iron in the bag
export async function wearIron(agent) {
    const bot = agent.bot;
    if (!agent.base?.on || !agent.base.now?.part || isGeared(bot) || !canForge(bot) || ironOn(bot) === agent.worn) return;
    agent.worn = ironOn(bot); // the same iron is not tried twice
    await armUp(agent, false);
}

// A trodden path from the new door to the first one, with a torch beside it now and then: one place instead of loose houses
async function farmWork(agent) {
    const bot = agent.bot, b = agent.base, heart = heartOf(agent), dir = path.join('bots', agent.name, 'buildings');
    if (bot.entity.position.distanceTo(heart) > 30) await goHome(bot, heart);
    if (!b.field) {
        const boxes = fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => read(path.join(dir, f))).filter(x => x?.origin).map(x => { const e = expand(x.design); return { x: x.origin[0], z: x.origin[2], w: e.width, d: e.depth }; });
        const f = findField(bot, heart, (x, z) => boxes.some(h => x >= h.x - 2 && z >= h.z - 2 && x < h.x + h.w + 2 && z < h.z + h.d + 2));
        if (!f) { b.field = { none: true }; console.log('field: no flat ground by the water near the base'); return save(agent); }
        b.field = f;
        bot.chat(`Good ground by the water. Making a wheat field there, ${f.w} by ${f.d}.`);
        console.log(`field: ${f.w} by ${f.d} at ${f.x0} ${f.y} ${f.z0}`);
        save(agent);
    }
    const f = b.field, r = await tend(bot, f, heart);
    if (bot.interrupt_code || !r) return;
    if (!f.fenced && r.tilled > f.w * f.d / 2) { if (await fence(bot, f, heart, b.wood || 'oak') > 0) f.fenced = true; save(agent); }
    if (bot.interrupt_code) return;
    const bread = await bake(bot);
    if (bread) bot.chat(`${bread} fresh bread in the chest at home.`);
    f.last = Date.now();
    f.sown = r.sown;
    save(agent);
}

async function layPath(agent, name) {
    const bot = agent.bot, from = doorstep(agent, name), to = doorstep(agent, agent.base.done[0].name), stop = () => bot.interrupt_code;
    if (!from || !to) return;
    await walkTo(bot, new pf.goals.GoalNear(from.x, from.y + 1, from.z, 2));
    const m = new pf.Movements(bot);
    Object.assign(m, { canDig: false, canOpenDoors: false, allow1by1towers: false, scafoldingBlocks: [] });
    const way = bot.pathfinder.getPathFromTo(m, bot.entity.position, new pf.goals.GoalNear(to.x, to.y + 1, to.z, 1), { timeout: 4000 });
    let route = null;
    for (const step of way) { route = step.result; if (route.status !== 'partial') break; }
    if (route?.status !== 'success') return console.log(`path: no way from ${name} to the first house`);
    let trodden = 0, lit = 0;
    for (const [i, n] of route.path.entries()) {
        if (stop()) break;
        const p = new Vec3(Math.floor(n.x), Math.floor(n.y) - 1, Math.floor(n.z)), shovel = bot.inventory.items().find(t => /_shovel$/.test(t.name));
        if (bot.entity.position.distanceTo(p) > 3.5) await walkTo(bot, new pf.goals.GoalNear(p.x, p.y + 1, p.z, 2), 8000);
        for (const q of [p, p.offset(i % 2 ? 1 : 0, 0, i % 2 ? 0 : 1)]) {
            const b = bot.blockAt(q), above = bot.blockAt(q.offset(0, 1, 0));
            if (!shovel || !/^(grass_block|dirt|coarse_dirt|podzol)$/.test(b?.name || '')) continue;
            try {
                if (above && /grass|fern|litter|flower|dandelion|poppy|bush/.test(above.name)) await bot.dig(above, true);
                if (bot.heldItem?.name !== shovel.name) await bot.equip(shovel, 'hand');
                await bot.lookAt(q.offset(0.5, 1, 0.5));
                await bot.activateBlock(b, new Vec3(0, 1, 0));
                await sleep(150);
                if (bot.blockAt(q)?.name === 'dirt_path') trodden++;
            } catch (e) { console.log(`path: ${e.message}`); }
        }
        if (i % 7 === 3 && bot.inventory.items().some(t => t.name === 'torch')) { const s = [[2, 0], [-2, 0], [0, 2], [0, -2]].map(([x, z]) => p.offset(x, 1, z)).find(s => bot.blockAt(s)?.name === 'air' && /grass_block|dirt$/.test(bot.blockAt(s.offset(0, -1, 0))?.name || '')); if (s && await skills.placeBlock(bot, 'torch', s.x, s.y, s.z)) lit++; }
    }
    console.log(`path: ${trodden} blocks and ${lit} torches from ${name} to the first house`);
}

// "Put it in the chest" means one at home, not the nearest one in the world
export async function nearHome(agent) {
    const heart = heartOf(agent);
    if (heart && agent.bot.entity.position.distanceTo(heart) > 20) await goHome(agent.bot, heart);
}

// "Is there any iron at the base?" Opens every chest and barrel of his houses and counts, his own bag included
export async function stock(agent) {
    const bot = agent.bot, heart = heartOf(agent), all = {}, say = t => skills.log(bot, t);
    if (!heart) return say('There is no base yet.');
    // asked from the far forest at night he walked 200 blocks home in the dark to look, and never got there
    const last = agent.base?.counted;
    if (last && bot.entity.position.distanceTo(heart) > 80) return say(`I am ${Math.round(bot.entity.position.distanceTo(heart))} blocks from the base, so this is from memory, counted ${Math.round((Date.now() - last.t) / 60000)} minutes ago. In the chests and barrels: ${last.list}. In my own bag: ${Object.entries(world.getInventoryCounts(bot)).map(([n, c]) => `${c} ${n}`).join(', ') || 'nothing'}.`);
    const near = () => bot.findBlocks({ matching: b => /^(chest|barrel|trapped_chest)$/.test(b.name), point: heart, maxDistance: 40, count: 30 });
    if (bot.entity.position.distanceTo(heart) > 30) await goHome(bot, heart);
    let opened = 0, left = near().length;
    const seen = new Set();
    for (const p of near().sort((a, b) => a.distanceTo(bot.entity.position) - b.distanceTo(bot.entity.position))) {
        if (bot.interrupt_code) return;
        left--;
        if (seen.has(`${p}`)) continue;
        // both halves of a double chest show the same things
        const b = bot.blockAt(p), type = b.getProperties?.().type;
        if (type && type !== 'single') for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const q = p.offset(x, 0, z), n = bot.blockAt(q); if (n?.name === b.name && n.getProperties().type !== 'single' && n.getProperties().facing === b.getProperties().facing) seen.add(`${q}`); }
        try {
            if (bot.entity.position.distanceTo(p) > 3.5) await walkTo(bot, new pf.goals.GoalNear(p.x, p.y, p.z, 2), 20000);
            const box = await Promise.race([bot.openContainer(bot.blockAt(p)), sleep(5000)]);
            if (!box) continue;
            for (const i of box.containerItems()) all[i.name] = (all[i.name] || 0) + i.count;
            opened++;
            await box.close();
        } catch (e) { console.log(`chest ${p}: ${e.message}`); }
    }
    const list = o => Object.entries(o).map(([n, c]) => `${c} ${n}`).join(', ') || 'nothing';
    if (opened && agent.base) { agent.base.counted = { t: Date.now(), list: list(all) }; save(agent); }
    say(`In the ${opened} chests and barrels I could open at the base: ${list(all)}. In my own bag: ${list(world.getInventoryCounts(bot))}.`);
}

// Pillars and bits of wall he climbed on, and workbenches left in the grass: gone after every project, like a player would
async function tidy(agent) {
    const bot = agent.bot, heart = heartOf(agent), stop = () => bot.interrupt_code, end = Date.now() + 5 * 60000, dir = path.join('bots', agent.name, 'buildings');
    const plans = fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => read(path.join(dir, f))).filter(b => b?.origin), mine = new Set();
    for (const b of plans) for (const w of layout(b.design, new Vec3(...b.origin), b.wood || 'oak')) mine.add(`${w.pos}`);
    const indoors = p => plans.some(b => { const e = expand(b.design); return p.x >= b.origin[0] && p.z >= b.origin[2] && p.x < b.origin[0] + e.width && p.z < b.origin[2] + e.depth; });
    const free = p => { const b = bot.blockAt(p); return !!b && (!solid(b) || /leaves/.test(b.name)) && !/water|lava/.test(b.name); };
    // plain dirt under the open sky with open sides does not grow: somebody put it there
    const junk = p => {
        const b = bot.blockAt(p);
        if (!b || mine.has(`${p}`) || !placedByMe(bot, p)) return false; // a dirt hut next door is somebody's house
        if (b.name === 'crafting_table') return !indoors(p);
        return /^(dirt|cobblestone|.*_planks)$/.test(b.name) && free(p.offset(0, 1, 0)) && [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([x, z]) => free(p.offset(x, 0, z))).length >= 2;
    };
    let gone = 0;
    const skip = new Set();
    while (!stop() && Date.now() < end) {
        const me = bot.entity.position;
        // the topmost block of every column, or all the dirt underground gets in the way
        const tops = [];
        for (let x = -36; x <= 36; x++) for (let z = -36; z <= 36; z++) for (let y = 16; y > -6; y--) { const q = heart.offset(x, y, z), b = bot.blockAt(q); if (!b) break; if (solid(b) && !/leaves/.test(b.name)) { tops.push(q); break; } }
        const p = tops.filter(q => !skip.has(`${q}`) && junk(q)).sort((a, b) => a.distanceTo(me) - a.y * 0.5 - b.distanceTo(me) + b.y * 0.5)[0];
        if (!p) break;
        if (me.distanceTo(p) > 4) await walkTo(bot, new pf.goals.GoalNear(p.x, Math.min(p.y, Math.floor(me.y) + 3), p.z, 3), 15000);
        try {
            if (bot.entity.position.offset(0, 1.6, 0).distanceTo(p.offset(0.5, 0.5, 0.5)) > 5) throw new Error('out of reach');
            await bot.tool.equipForBlock(bot.blockAt(p));
            await bot.dig(bot.blockAt(p), true);
            gone++;
        } catch { skip.add(`${p}`); }
    }
    if (gone) await skills.pickupNearbyItems(bot);
    console.log(`yard: ${gone} blocks cleared, ${skip.size} out of reach`);
    return !stop();
}

// what he would have to dig, chop and mine for a drawing, after what is in his bag
function cost(agent, name, { enough, iron }) {
    const bot = agent.bot, { design } = read(buildingFile(agent, name)), { wood } = nearby(bot), need = {};
    for (const [b, n] of Object.entries(missingItems(bot, layout(design, new Vec3(0, -1000, 0), wood)))) need[b === 'bed' ? 'white_bed' : b.replace('wall_torch', 'torch')] = n;
    const { dig } = workOut(need, world.getInventoryCounts(bot), wood), total = Object.values(dig).reduce((a, b) => a + b, 0);
    return { total, dig, fair: total <= enough * 1.1 && (dig.raw_iron || 0) <= iron && !dig.raw_copper && !dig.raw_gold };
}

async function choose(agent) {
    const b = agent.base, now = stage(agent), size = n => { const s = read(buildingFile(agent, n)); return s?.origin ? ` at ${s.origin.join(' ')}` : ''; };
    const system = 'You look after a survival base in Minecraft for a friend who is out adventuring. You decide what gets built next. ' +
        `Everything is gathered and placed by hand by one builder. ${now.scale} ` +
        'Pick what helps most in daily survival right now, looking at what already stands. The first project is always a home with a bed, a chest, a crafting table and a furnace. Every project stands on its own on flat ground: nothing dug out, nothing underground, nothing attached to another building. Never repeat the purpose of something that stands, and a place to store things is needed only once. Crops are taken care of already: no farms, fields or gardens. Everything in it has to be makeable from ' + now.stuff + ', so nothing for enchanting, brewing or redstone. ' +
        'Answer with one JSON object and nothing else, with the keys title (two to four plain words), what (one or two sentences for the architect: purpose, size, shape, what is inside) and why (one short casual sentence to your friend about why this comes next).';
    const ask = `What your friend asked for: ${b.wishes.join(' / ') || 'a good base'}\nStanding: ${b.done.map(d => `${d.title}${size(d.name)} (${d.what})`).join('; ') || 'nothing yet'}\nDid not work out: ${b.failed.slice(-5).map(d => d.title).join(', ') || 'nothing'}\nWhat comes next?`;
    const cap = settings.reasoning_budget;
    settings.reasoning_budget = 600;
    let res;
    try { res = await agent.prompter.chat_model.sendRequest([{ role: 'user', content: ask }], system); } finally { settings.reasoning_budget = cap; }
    try {
        const j = JSON.parse(String(res).match(/\{[\s\S]*\}/)[0]);
        if (!j.title || !j.what) throw new Error('incomplete');
        let name = j.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 34);
        for (let i = 2, n = name; fs.existsSync(buildingFile(agent, name)); i++) name = `${n}_${i}`;
        console.log(`base: next is ${name}: ${j.what}`);
        return { name, title: j.title, what: j.what, why: j.why || '' };
    } catch (e) { console.log(`base: no usable plan (${e.message}): ${String(res).slice(0, 200)}`); return null; }
}
