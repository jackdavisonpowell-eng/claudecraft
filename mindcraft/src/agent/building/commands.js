// The two building steps the model sees: !designBuilding draws and checks, !build puts it in the world.
import fs from 'fs';
import path from 'path';
import pf from 'mineflayer-pathfinder';
import Vec3 from 'vec3';
import settings from '../settings.js';
import * as mc from '../../utils/mcdata.js';
import { designBuilding, expand, materials } from './design.js';
import { buildDesign, layout, missingItems, knows, nextPart, pickSite, woodOf } from './build.js';
import { nearby, otherWood, rewood, supply, workOut } from './gather.js';
import { getInventoryCounts } from '../library/world.js';
import { isNight } from '../survival.js';
import * as skills from '../library/skills.js';
import { fetchDrop, goHome, heartOf, packFood, shelter, wearIron } from './base.js';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { unreachable } from './design.js';
import { layoutCells } from './build.js';
import { decorate, frontDoor, rotate } from './details.js';
import { Land } from './land.js';
import { Architects, paletteFor } from './concept.js';
import { portrait } from './look.js';
import { better, critique, order as redrawOrder } from './polish.js';
import { fellTrees, settle, survey } from './town.js';
import { Flyer } from './creative.js';

const THINKING = 2500; // a drawing needs more thought than the per-command cap
const slug = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'building';
const folder = agent => path.join('bots', agent.name, 'buildings');
const list = items => Object.entries(items).map(([n, c]) => `${c} ${n}`).join(', ');

function references() {
    try {
        const files = fs.readdirSync('blueprints').filter(f => f.endsWith('.txt')).sort(() => Math.random() - 0.5).slice(0, 2);
        return files.map(f => fs.readFileSync(path.join('blueprints', f), 'utf8'));
    } catch { return []; } // tools/extract-blueprints.mjs has not been run
}

export async function design(agent, name, brief, size = {}) {
    // two drawings at once fought over the same file and the same legs
    if (agent.drawing) return `Already drawing "${agent.drawing}". Wait for it to finish.`;
    // a castle that stood for a quarter lost its drawing to a small hall of the same name, because the chat went quiet and he felt like designing
    const before = path.join(folder(agent), `${slug(name)}.json`), old = agent.bot.game.gameMode === 'survival' && fs.existsSync(before) && JSON.parse(fs.readFileSync(before, 'utf8'));
    if (old?.origin && !old.finished) return `"${name}" is already being built at ${old.origin.join(', ')}, from a drawing that stays. Use !build("${name}") to go on, or give a new building a name of its own.`;
    if (old?.origin) return `"${name}" already stands at ${old.origin.join(', ')}. Give the new building a name of its own.`;
    if (old && agent.base?.on && agent.base.now?.name === slug(name)) return `"${name}" is drawn already and next in line. Use !build("${name}").`;
    agent.drawing = name;
    try { return await draw(agent, name, brief, size); } finally { agent.drawing = null; }
}

// Ten of a crew asked one model for a drawing at once: nobody had one after five minutes, and three were cut off while they waited.
// One draws at a time, first come first served, and starts building while the next one draws.
async function turn(me) {
    if (!settings.crew?.length) return () => {};
    const dir = path.join('bots', '.drawing'), mine = `${Date.now()}-${process.pid}-${me}`, alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, mine), '');
    const leave = f => fs.rmSync(path.join(dir, f), { force: true });
    for (;;) {
        const line = fs.readdirSync(dir).sort();
        for (const f of line) if (f !== mine && !alive(+f.split('-')[1])) leave(f);
        if (!line.length || line[0] === mine || !line.includes(mine)) return () => leave(mine);
        await new Promise(r => setTimeout(r, 1000));
    }
}

async function draw(agent, name, brief, size = {}) {
    const model = agent.prompter.chat_model;
    const ask = async (system, turns) => {
        const cap = settings.reasoning_budget;
        settings.reasoning_budget = THINKING;
        try { return await model.sendRequest(turns, system); } finally { settings.reasoning_budget = cap; }
    };
    // planning takes a minute or two: walk the site and say what is going on, or it looks like the bot froze
    const bot = agent.bot, home = bot.entity.position.clone();
    const stroll = setInterval(() => {
        if (bot.pathfinder.isMoving() || agent.actions.currentActionLabel) return; // only when he has nothing better to do
        const a = Math.random() * 2 * Math.PI, r = 4 + Math.random() * 6;
        const m = new pf.Movements(bot);
        m.canDig = false;
        m.allow1by1towers = false;
        m.scafoldingBlocks = [];
        bot.pathfinder.setMovements(m);
        bot.pathfinder.goto(new pf.goals.GoalNearXZ(home.x + Math.cos(a) * r, home.z + Math.sin(a) * r, 1)).catch(() => {});
    }, 5000);
    bot.chat(`Planning the ${name}. Let me walk the site.`);
    let result, done = () => {};
    try {
        done = await turn(agent.name);
        result = await designBuilding({ ask, brief, rich: bot.game.gameMode === 'creative', big: !!size.big, extra: bot.game.gameMode === 'creative' ? 'Between 9 and 19 blocks on each side, whatever suits the order.' : size.extra || '', refs: references(), stock: bot.game.gameMode === 'survival' && !settings.materials_given ? nearby(bot).text : '', isBlock: b => mc.getBlockId(b) != null, log: text => {
            console.log(text);
            const m = text.match(/^design try (\d+): (.*)/);
            if (m) bot.chat(m[2] === 'ok' ? `Plan ${m[1]} works. Time to build.` : `Plan ${m[1]} isn't right: ${m[2].split(/[.|]/)[0].slice(0, 110)}. Drawing it again.`);
        } });
    } finally {
        done();
        clearInterval(stroll);
        if (!agent.actions.currentActionLabel) bot.pathfinder.setGoal(null);
    }
    if (!result) return 'The design failed: the model did not return a drawing. Try again with a simpler description.';
    if (result.problems.length) return `The design for "${name}" is not buildable yet: ${result.problems.join(' ')} Try again with a smaller or simpler description.`;
    fs.mkdirSync(folder(agent), { recursive: true });
    // a lightning rod is copper, and he turned down every drawing with a stone spire for it
    if (bot.game.gameMode !== 'creative') for (const k of ['roof', 'tower']) if (result.design[k]) result.design[k].tip = 'torch';
    fs.writeFileSync(path.join(folder(agent), `${slug(name)}.json`), JSON.stringify({ design: result.design, origin: null }, null, 1));
    const { width, depth } = expand(result.design);
    if (bot.game.gameMode === 'creative') return `Designed "${result.design.title}", ${width} by ${depth}. Now use !build("${name}"). Nothing has to be gathered in creative mode.`;
    if (bot.game.gameMode === 'survival' && !settings.materials_given) return `Designed "${result.design.title}", ${width} by ${depth}. Now use !build("${name}"): it gathers the materials and builds.`;
    return `Designed "${result.design.title}", ${width} by ${depth}. It needs: ${list(materials(result.design))}. Gather these, then use !build("${name}").`;
}

export async function build(agent, name) {
    const bot = agent.bot, file = path.join(folder(agent), `${slug(name)}.json`);
    const say = text => { bot.output += text + '\n'; console.log(text); };
    if (!fs.existsSync(file)) {
        const known = fs.existsSync(folder(agent)) ? fs.readdirSync(folder(agent)).filter(f => f.endsWith('.json')).map(f => `!build("${f.slice(0, -5)}")`) : [];
        return say(`There is no design called "${name}". ${known.length ? `You already have: ${known.join(', ')}.` : 'Make one with !designBuilding first.'}`);
    }
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (bot.game.gameMode === 'creative') return await buildFlying(agent, name, saved, file, say);
    let wood = saved.wood || agent.base?.wood || (bot.game.gameMode === 'survival' && !settings.materials_given ? nearby(bot).wood : woodOf(bot));
    // "not found" was for good: five of six goes at a gate house ended in seconds, with the nearest oaks all chopped. Another go looks
    // again, and a house that is only on paper can just as well be made of the wood that does grow here
    if (bot.game.gameMode === 'survival' && !settings.materials_given) {
        const other = !saved.origin && bot.notFound?.has(`${wood}_log`) && otherWood(bot, wood);
        if (other) {
            say(`No ${wood} left around here, so it will be ${other}.`);
            saved.design = rewood(saved.design, wood, other);
            saved.wood = wood = other;
            fs.writeFileSync(file, JSON.stringify(saved, null, 1));
        }
        for (const item of [`${wood}_log`, 'cobblestone', 'coal', ...(agent.base?.now?.part ? ['sand'] : [])]) bot.notFound?.delete(item);
    }
    // in survival: get what is missing first. Other buildings of mine are not a quarry
    const wallsFirst = !!heartOf(agent) && !saved.bedOnly; // every wall stands before he goes looking for sheep
    const part = agent.base?.now?.name === slug(name) && agent.base.now.part || 0; // too much for one bag: load by load, from the ground up
    // The trees near a big building are gone long before it stands. Once he has to go for wood he brings it for the loads after this one
    // too, and a fight on the way does not send him home with half of it
    const log = `${wood}_log`, haul = (need, all) => {
        const bag = getInventoryCounts(bot), logs = want => workOut(want, bag, wood).dig[log] || 0, now = logs(need);
        if (!now && !agent.hauling) return;
        delete all.bed;
        const more = Math.min(256 - (bag[log] || 0), logs(all)) - now;
        agent.hauling = more > 0;
        if (more <= 0) return;
        need[log] = (need[log] || 0) + more + (bag[log] || 0);
        need[log] -= Math.max(0, logs(need) - now - more); // what planks and stairs take out of the bag is not counted twice
    };
    const fetchMissing = async whole => {
        // the forest is for the day: two creepers in the dark cost him 11 and 13 health with a hundred logs on him. At night he lays what those are good for
        let load = part;
        // and by day as well once there is a good load in the bag: he came home with 255 logs and turned round for two more
        if (part && (isNight(bot) || !agent.hauling && getInventoryCounts(bot)[log] >= 64)) {
            const bag = getInventoryCounts(bot), short = n => { const want = missingItems(bot, nextPart(bot, whole, n)); delete want.bed; return workOut(want, bag, wood).dig[log]; };
            while (load > 40 && short(load)) load -= 20;
            if (load > 40) agent.hauling = false; else load = part;
            // two logs in the bag and a night to go: he set out for the far forest in the dark. In bed the night is over in a moment
            if (load === part && isNight(bot) && short(part) > 20 && heartOf(agent) && bot.entity.position.distanceTo(heartOf(agent)) < 150) {
                console.log('night and no wood for the walls: to bed first');
                await shelter(agent);
                if (bot.interrupt_code) return;
            }
        }
        const plan = part ? nextPart(bot, whole, load) : whole;
        if (bot.game.gameMode !== 'survival' || settings.materials_given) return;
        for (let round = 0; round < 3 && !bot.interrupt_code; round++) {
            const missing = missingItems(bot, plan), need = {};
            for (const [b, n] of Object.entries(missing)) need[b === 'bed' ? 'white_bed' : b.replace('wall_torch', 'torch')] = n;
            if (part && !round) haul(need, missingItems(bot, whole));
            if (!Object.keys(need).length) return;
            if (round && wallsFirst && Object.keys(need).every(n => /_bed$/.test(n))) return;
            const keep = fs.readdirSync(folder(agent)).filter(f => f.endsWith('.json')).map(f => JSON.parse(fs.readFileSync(path.join(folder(agent), f), 'utf8'))).filter(b => b.origin).map(b => { const e = expand(b.design), o = new Vec3(...b.origin); return { min: o, max: o.offset(e.width, 16, e.depth) }; });
            const plan2 = await supply(bot, need, { wood, keep, noHunt: wallsFirst, say: t => { console.log(t); if (t !== agent.lastSaid) bot.chat(t.slice(0, 200)); agent.lastSaid = t; } }); // the same line once, not every round
            if (!bot.interrupt_code) agent.hauling = false;
            // no sand anywhere near: lattice windows, like anyone would make
            // a big one gets its panes with a later load: every window of the castle nearly went to lattice with 400 sand around it
            const sandy = part && bot.findBlock({ matching: b => b.name === 'sand', maxDistance: 128 });
            if (plan2.gone?.includes('sand') && !sandy) { let n = 0; for (const st of Object.values(saved.design.columns)) for (const c of st) if (/glass/.test(c.block)) { c.block = 'fence'; n++; } if (n) { say('No sand to be found, so the windows get wooden lattice.'); fs.writeFileSync(file, JSON.stringify(saved, null, 1)); return; } }
            // nor clay or coloured stone: cobblestone does the same job
            const rare = [['clay_ball', /^brick(?=s$|_)/], ['granite', /^(polished_)?granite/], ['andesite', /^(polished_)?andesite/], ['diorite', /^(polished_)?diorite/]].filter(([i]) => plan2.gone?.includes(i));
            let swapped = 0;
            for (const st of Object.values(saved.design.columns)) for (const c of st) for (const [, re] of rare) if (re.test(c.block)) { c.block = c.block === 'bricks' ? 'cobblestone' : c.block.replace(re, 'cobblestone'); swapped++; }
            if (swapped) { fs.writeFileSync(file, JSON.stringify(saved, null, 1)); return 'changed'; }
            // nobody can make it here: a barrel stands there just as well
            if (Object.keys(plan2.unknown).length) {
                console.log(`no way to get ${JSON.stringify(plan2.unknown)}`);
                let n = 0;
                for (const st of Object.values(saved.design.columns)) for (const c of st) if (plan2.unknown[c.block] && !/barrel|bed|door|glass/.test(c.block)) { c.block = 'barrel'; n++; }
                if (n) { fs.writeFileSync(file, JSON.stringify(saved, null, 1)); return 'changed'; }
            }
        }
    };
    await fetchDrop(agent);
    if (bot.interrupt_code) return say(`Stopped on the way to my things. Use !build("${name}") to go on.`);
    const { width, depth } = expand(saved.design);
    // died, or wandered off: work starts from home, or he settles wherever he woke up
    if (heartOf(agent) && bot.entity.position.distanceTo(heartOf(agent)) > (saved.origin && part && knows(layout(saved.design, new Vec3(...saved.origin), wood)) ? 340 : 130)) { await goHome(bot, heartOf(agent)); if (bot.interrupt_code) return say(`Stopped on the way home. Use !build("${name}") to go on.`); }
    // at the bottom of a flooded shaft the way to the bread went under water, and he turned back for air every ten seconds for a hundred logs' worth of time
    const flooded = () => bot.entity.isInWater && Array.from({ length: 24 }, (_, y) => bot.blockAt(bot.entity.position.offset(0, y + 2, 0))).some(b => b?.boundingBox === 'block');
    if (flooded()) {
        console.log(`in water with rock overhead at ${bot.entity.position.floored()}: up and out first`);
        await Promise.race([skills.goToSurface(bot).catch(e => console.log(`up: ${e.message}`)), new Promise(r => setTimeout(r, 150000))]);
        if (bot.interrupt_code) return say(`Stopped on the way out of the water. Use !build("${name}") to go on.`);
    }
    await packFood(agent);
    if (!bot.interrupt_code) await wearIron(agent);
    if (bot.interrupt_code) return say(`Stopped while getting food. Use !build("${name}") to go on.`);
    if (!saved.origin) {
        if (await fetchMissing(layout(saved.design, new Vec3(0, -1000, 0), wood)) === 'changed') await fetchMissing(layout(saved.design, new Vec3(0, -1000, 0), wood));
        if (bot.interrupt_code) return say(`Stopped while gathering for "${name}". Use !build("${name}") to go on.`);
        // nothing is started until half of it is in hand: shells of abandoned houses helped nobody
        const need = materials(saved.design), total = part || Object.values(need).reduce((a, b) => a + b, 0);
        const all = layout(saved.design, new Vec3(0, -1000, 0), wood).map(w => ({ ...w })), missing = missingItems(bot, part ? nextPart(bot, all, part) : all);
        const short = Object.values(missing).reduce((a, b) => a + b, 0);
        if (short > total / 2) return say(`Not started: too few materials. Still missing ${list(missing)}.`);
        // a base grows around one place, wherever the last log came from, with room to walk between the houses
        const heart = heartOf(agent);
        let site = null;
        // a level spot anywhere around before a hillside next door: twenty minutes went into digging one away, with nothing built
        const around = heart ? [[0, 0], [26, 0], [0, 26], [-26, 0], [0, -26], [26, 26], [-26, -26], [26, -26], [-26, 26], ...(Math.max(width, depth) > 12 ? [[50, 0], [0, 50], [-50, 0], [0, -50]] : [])] : [[0, 0]];
        for (const [dx, dz, most] of heart ? [...around.map(a => [...a, width * depth * 0.6]), ...around.map(a => [...a, Infinity])] : [[0, 0, Infinity]]) {
            if (heart && !dx && !dz) await goHome(bot, heart);
            if (heart) await skills.goToPosition(bot, heart.x + dx, heart.y, heart.z + dz, 6);
            if (bot.interrupt_code) return say(`Stopped while looking for a place for "${name}". Use !build("${name}") to go on.`);
            site = heart ? pickSite(bot, width + 4, depth + 4, 28, most)?.offset(2, 0, 2) : pickSite(bot, width, depth);
            if (site) break;
        }
        if (!site) return say(`No flat dry spot of ${width} by ${depth} within 28 blocks. Walk somewhere more open and try again.`);
        Object.assign(saved, { origin: [site.x, site.y, site.z], wood });
        if (agent.base?.on) agent.base.wood ??= wood; // the whole base in one kind of wood
        fs.writeFileSync(file, JSON.stringify(saved, null, 1));
    }
    const origin = new Vec3(...saved.origin);
    // home first when it is out of sight, or every block of it looks missing
    // A five second fight in the forest used to send him a hundred blocks home and back, every time
    if (heartOf(agent) && !(part && knows(layout(saved.design, origin, wood)))) await goHome(bot, origin);
    for (let t = 0; t < 6 && !part && !bot.blockAt(origin) && !bot.interrupt_code; t++) await skills.goToPosition(bot, origin.x, origin.y + 1, origin.z, 12);
    if (await fetchMissing(layout(saved.design, origin, wood)) === 'changed') await fetchMissing(layout(saved.design, origin, wood));
    // something to stand on up there: a keep stopped at 95% with the blocks for the tower in hand and no dirt to climb on
    // Only for as high as this load goes: ten minutes went into dirt for a tower before the floor was laid
    const whole = layout(saved.design, origin, wood), tall = Math.max(origin.y, ...(part ? nextPart(bot, whole, part) : whole).map(w => w.pos.y)) - origin.y, climb = Math.min(192, tall * 10);
    if (tall > 8 && heartOf(agent) && bot.game.gameMode === 'survival' && !settings.materials_given && !bot.interrupt_code && bot.inventory.emptySlotCount() > 3) await supply(bot, { dirt: climb }, { wood, say: t => console.log(t) });
    // back from the mine first: he tried to lay two thousand blocks one by one from the bottom of a cave a hundred blocks away
    const far = () => heartOf(agent) && bot.game.gameMode === 'survival' && bot.entity.position.distanceTo(origin.offset(width / 2, 0, depth / 2)) > Math.max(width, depth) + 24;
    for (let t = 0; t < 2 && far() && !bot.interrupt_code; t++) await goHome(bot, origin);
    if (far()) return say(`NOT FINISHED: still on the way back to "${name}" at ${origin.x}, ${origin.y + 1}, ${origin.z}. Use !build("${name}") to go on.`);
    const r = await buildDesign(bot, saved.design, origin, { wood, log: console.log, progress: (done, total, step = 'building') => fs.writeFileSync(path.join(folder(agent), 'progress.txt'), `${name}|${done}|${total}|${step}`) });
    const where = `at ${origin.x}, ${origin.y + 1}, ${origin.z}`;
    if (r.done !== r.total) fs.writeFileSync(file, JSON.stringify({ ...saved, share: r.done / r.total, bedOnly: r.total - r.done <= 2 * (r.missing.bed || 0) }, null, 1));
    if (r.done === r.total) fs.writeFileSync(file, JSON.stringify({ ...saved, finished: true }, null, 1));
    if (r.done === r.total) return say(`FINISHED and checked: all ${r.total} blocks of "${name}" stand ${where}.` + (r.rooms?.total ? ` Walked through it: ${r.rooms.reached} of ${r.rooms.total} spots reached.` : ''));
    say(`NOT FINISHED: "${name}" ${where} has ${r.done} of ${r.total} blocks (${Math.floor(r.done / r.total * 100)}%). ` +
        (Object.keys(r.missing).length ? `Still missing: ${list(r.missing)}. Gather them and use !build("${name}") again.` : `Use !build("${name}") again to place the rest.`));
}

// In creative: fly, no scaffolding, all the trimmings, and the house set into the ground where it fits best.
async function buildFlying(agent, name, saved, file, say) {
    const bot = agent.bot, size = 64, at = saved.origin ? new Vec3(...saved.origin) : bot.entity.position.floored();
    const d = saved.design, raw = expand(d), door = frontDoor(d, unreachable(d, false).reached);
    if (!saved.plan) {
        const land = await Land.read(bot, at.x - size / 2, at.z - size / 2, size, async () => {}), map = survey((x, y, z) => land.name(x, y, z), land.x0, land.z0, size, (x, y, z) => land.biome(x, y, z)), palette = paletteFor(map);
        const house = decorate(d, raw, { wood: palette.wood, seed: name, bush: palette.bush });
        // the flattest dry place close by
        let best = null;
        // what the others of the crew put up, or are about to, is as taken as his own
        const homes = [folder(agent), ...(settings.crew || []).filter(n => n !== agent.name).map(n => path.join('bots', n, 'buildings'))].filter(f => fs.existsSync(f));
        const built = homes.flatMap(h => fs.readdirSync(h).filter(f => f.endsWith('.json')).map(f => { try { return JSON.parse(fs.readFileSync(path.join(h, f), 'utf8')); } catch { return {}; } })).filter(b => b.origin).map(b => {
            const ps = (b.plan || []).filter(w => w.block !== 'air').map(w => w.at), e = ps.length ? null : expand(b.design), o = b.origin;
            return ps.length ? { x0: Math.min(...ps.map(p => p[0])), x1: Math.max(...ps.map(p => p[0])), z0: Math.min(...ps.map(p => p[2])), z1: Math.max(...ps.map(p => p[2])) } : { x0: o[0], x1: o[0] + e.width, z0: o[2], z1: o[2] + e.depth };
        });
        // and no house of one's own in the middle of a town or a project of the crew
        for (const n of new Set([agent.name, ...(settings.crew || [])])) { const t = path.join('bots', n, 'towns'); for (const d of fs.existsSync(t) ? fs.readdirSync(t) : []) { const f = path.join(t, d, 'box.json'); if (fs.existsSync(f)) built.push(JSON.parse(fs.readFileSync(f, 'utf8'))); } }
        for (let x = 4; x + house.width < size - 4; x++) for (let z = 4; z + house.depth < size - 10; z++) {
            const ys = [];
            let bad = 0;
            for (let i = -1; i <= house.width; i++) for (let j = -1; j <= house.depth + 3; j++) { const k = (x + i) * size + z + j; ys.push(map.h[k]); bad += map.water[k] * 5 + (map.tree[k] === 1 ? 0.6 : 0); }
            const X = land.x0 + x, Z = land.z0 + z, near = built.some(b => X - 4 <= b.x1 && X + house.width + 3 >= b.x0 && Z - 4 <= b.z1 && Z + house.depth + 4 >= b.z0);
            if (near) continue;
            ys.sort((a, b) => a - b);
            const score = (ys.at(-1) - ys[0]) * 3 + bad + Math.hypot(x + house.width / 2 - size / 2, z + house.depth / 2 - size / 2) * 0.25;
            if (!best || score < best.score) best = { score, x, z, y: ys[ys.length >> 1] };
        }
        if (!best) return say('No room for it here. Go somewhere more open and try again.');
        const town = { use: new Uint8Array(size * size), level: map.h }, plot = { x0: best.x, z0: best.z, x1: best.x + house.width - 1, z1: best.z + house.depth - 1, y: best.y, front: door?.facing || 'south' };
        const { origin, ground } = settle(map, town, plot, house, door, palette), want = new Map();
        // Jack, next to a quartz tower: "he didnt clear out the trees all the way". Every tree that reaches into the site goes as a whole, crown and all
        const used = new Uint8Array(size * size), claim = (x, z, m) => { for (let i = -m; i <= m; i++) for (let j = -m; j <= m; j++) if (x + i >= 0 && z + j >= 0 && x + i < size && z + j < size) used[(x + i) * size + z + j] = 1; };
        for (let x = plot.x0; x <= plot.x1; x++) for (let z = plot.z0; z <= plot.z1; z++) claim(x, z, 4);
        for (const w of ground) claim(w.pos.x - land.x0, w.pos.z - land.z0, 1);
        for (const w of fellTrees((x, y, z) => land.name(x, y, z), map, used)) want.set(`${w.pos.x},${w.pos.y},${w.pos.z}`, { ...w, phase: -6 });
        for (const w of [...ground, ...layoutCells(house, origin, palette.wood)]) want.set(`${w.pos.x},${w.pos.y},${w.pos.z}`, w);
        Object.assign(saved, { origin: [origin.x, origin.y, origin.z], plan: [...want.values()].map(({ pos, ...w }) => ({ ...w, at: [pos.x, pos.y, pos.z] })) });
        fs.writeFileSync(file, JSON.stringify(saved));
    }
    const plan = saved.plan.map(({ at: p, ...w }) => ({ ...w, pos: new Vec3(...p) })), physics = bot.physicsEnabled;
    const r = await new Flyer(bot, { rate: 12 }).build(plan, { halted: () => bot.interrupt_code, progress: (done, total) => fs.writeFileSync(path.join(folder(agent), 'progress.txt'), `${name}|${done}|${total}|building`) });
    bot._client.write('abilities', { flags: 0 });
    bot.physicsEnabled = physics;
    return say(r.done >= r.total * 0.995 ? `FINISHED and checked: ${r.done} of ${r.total} blocks of "${name}" stand at ${saved.origin.join(', ')}.` : `NOT FINISHED: "${name}" has ${r.done} of ${r.total} blocks. Use !build("${name}") again.`);
}

// where the crew put something up before: a new city goes elsewhere
export function standing(dir, parts = []) {
    const boxes = [];
    for (const n of settings.crew) {
        const home = path.join('bots', n, 'buildings'), towns = path.join('bots', n, 'towns');
        for (const f of fs.existsSync(home) ? fs.readdirSync(home).filter(q => q.endsWith('.json')) : []) try { const ps = (JSON.parse(fs.readFileSync(path.join(home, f), 'utf8')).plan || []).map(w => w.at); if (ps.length) boxes.push({ x0: Math.min(...ps.map(p => p[0])), x1: Math.max(...ps.map(p => p[0])), z0: Math.min(...ps.map(p => p[2])), z1: Math.max(...ps.map(p => p[2])) }); } catch { /* half written */ }
        for (const t of fs.existsSync(towns) ? fs.readdirSync(towns) : []) { const f = path.join(towns, t, 'box.json'); if (path.resolve(towns, t) !== dir && !parts.includes(path.resolve(towns, t)) && fs.existsSync(f)) boxes.push(JSON.parse(fs.readFileSync(f, 'utf8'))); }
    }
    // roads, a small box for every piece: the next place must not be put on top of one
    const roads = path.join('bots', settings.crew[0] || '', 'roads');
    for (const r of fs.existsSync(roads) ? fs.readdirSync(roads) : []) try { if (!r.includes('.gone') && path.resolve(roads, r) !== dir) for (const [x, , z] of JSON.parse(fs.readFileSync(path.join(roads, r, 'road.json'), 'utf8')).line) boxes.push({ x0: x - 5, x1: x + 5, z0: z - 5, z1: z + 5, road: true }); } catch { /* drawn, never laid */ }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'taken.json'), JSON.stringify(boxes));
    return path.join(dir, 'taken.json');
}

// A whole village or city, built by a crew of helpers that join the world for it. Needs creative mode and operator rights.
// what the city tool prints: commands for the server, and news for the chat
function follow(agent, crew) {
    const bot = agent.bot;
    agent.child = crew;
    let rest = '';
    crew.stdout.on('data', chunk => {
        const lines = (rest + chunk).split('\n');
        rest = lines.pop();
        for (const line of lines) {
            if (line.startsWith('CON ')) { if (agent.con) agent.con(line.slice(4).trim()); else bot.chat(`/${line.slice(4)}`); }
            else { console.log(line); const m = line.match(/\] (.*(?:heart at|drawings done|DONE|joins it to|no street could|no room left|looked at|small parks|repairs:).*)/); if (m) bot.chat(m[1].slice(0, 200)); }
        }
    });
    crew.stderr.on('data', d => console.error(String(d)));
}
const later = (agent, go) => { agent.then = [...(agent.then || []), go]; }; // everything that waits for the crew, in the order it was asked for
const next = agent => { const go = agent.then?.shift(); if (!go) return; if (!agent.then.length) agent.then = null; setTimeout(() => agent.bot.chat(String(go()).slice(0, 200)), 3000); };

// the towns of this scout, the closest first
export function townsOf(agent) {
    const home = path.join('bots', agent.name, 'towns'), p = agent.bot.entity.position;
    return (fs.existsSync(home) ? fs.readdirSync(home) : []).map(d => path.resolve(home, d)).filter(d => ['grid.json', 'concept.json', 'box.json'].every(f => fs.existsSync(path.join(d, f)))).map(dir => {
        const box = JSON.parse(fs.readFileSync(path.join(dir, 'box.json'), 'utf8')), concept = JSON.parse(fs.readFileSync(path.join(dir, 'concept.json'), 'utf8'));
        return { dir, box, concept, far: Math.hypot(p.x - (box.x0 + box.x1) / 2, p.z - (box.z0 + box.z1) / 2) };
    }).sort((a, b) => a.far - b.far);
}

const LITTLE = new Set('the and with that this those these please more some little very really make made look looks like better nicer improve polish upgrade building house tower place our all add give use from into for its but not'.split(' '));
const words = t => (t.toLowerCase().match(/[a-z]{3,}/g) || []).filter(w => !LITTLE.has(w));
const likeness = (want, text) => { const have = new Set(words(text)); return want.filter(w => have.has(w) || have.has(`${w}s`) || have.has(w.replace(/s$/, ''))).length; };

// "improve the city" | "improve the bank, more gold" | "undo that". Only ever when somebody asks.
export function improve(agent, message, { undo = false, target = '' } = {}) {
    if (agent.crew) { later(agent, () => improve(agent, message, { undo, target })); return `They are still busy with ${agent.crew}. That comes right after.`; }
    const towns = townsOf(agent), want = words(target);
    let at = null, only = [], lone = null;
    if (undo) {
        const last = [...towns.flatMap(t => { const s = path.join(t.dir, 'before'); return fs.existsSync(s) ? fs.readdirSync(s).map(n => ({ t, when: fs.statSync(path.join(s, n)).mtimeMs })) : []; }), ...standingAlone().filter(b => b.saved.before).map(b => ({ b, when: b.saved.before.when }))].sort((a, b) => b.when - a.when)[0];
        if (!last) return 'There is nothing to take back.';
        if (last.b) return alone(agent, last.b, message, true);
        at = last.t;
    } else if (want.length) {
        const found = [...towns.flatMap(t => Object.entries(t.concept.buildings).map(([id, b]) => ({ t, id, n: likeness(want, b.name) * 3 + likeness(want, b.what), name: b.name }))), ...standingAlone().map(b => ({ b, n: likeness(want, b.name) * 3 + likeness(want, b.saved.design.title || '') * 2, name: b.name }))].filter(c => c.n).sort((a, b) => b.n - a.n)[0];
        if (!found) return `I know no building like "${target}". Say it like this: improve the bank, or improve the city.`;
        if (found.b) lone = found.b; else { at = found.t; only = [found.id]; }
        agent.bot.chat(`Having a look at ${found.name.replace(/_/g, ' ')}.`);
    } else at = towns[0];
    if (lone) return alone(agent, lone, message, false);
    if (!at) return 'There is no city of ours here yet.';
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'), small = at.box.x1 - at.box.x0 < 150, note = path.join(at.dir, 'wish.txt');
    const crew = spawn(process.execPath, [path.join(root, 'tools/city.mjs'), 'here', path.basename(at.dir), small ? 'village' : 'city', '--dir', at.dir, '--relay', '--host', settings.host, '--port', String(settings.port), '--wish', fs.existsSync(note) ? fs.readFileSync(note, 'utf8') : '', '--rows', '--haiku', '6', '--together', settings.crew.join(','), '--improve', message, ...(only.length ? ['--only', only.join(',')] : []), ...(undo ? ['--undo'] : [])], { windowsHide: true });
    agent.crew = `${undo ? 'taking back changes in' : 'improving'} ${at.concept.name}`;
    follow(agent, crew);
    crew.on('exit', code => { agent.crew = null; next(agent); agent.history.add('system', code ? 'The improving stopped before it was done.' : `Done ${undo ? 'taking it back' : 'improving'} in ${at.concept.name}.`); });
    return undo ? `Taking back the last improvement in ${at.concept.name}.` : only.length ? 'On it.' : `On it. Repairs first, then parks and benches, then the worst looking buildings of ${at.concept.name}.`;
}

// buildings that a scout of the crew put up on his own, outside of any city
export function standingAlone() {
    return (settings.crew || []).flatMap(who => { const home = path.join('bots', who, 'buildings'); return (fs.existsSync(home) ? fs.readdirSync(home) : []).filter(f => f.endsWith('.json')).map(f => { try { return { who, name: f.slice(0, -5), file: path.join(home, f), saved: JSON.parse(fs.readFileSync(path.join(home, f), 'utf8')) }; } catch { return null; } }); }).filter(b => b?.saved.origin && b.saved.plan);
}

function alone(agent, b, message, undo) {
    agent.crew = `${undo ? 'taking back' : 'improving'} ${b.name.replace(/_/g, ' ')}`;
    redo(agent, b, message, undo).catch(err => { console.error(err); return 'That went wrong, the building stays as it is.'; }).then(text => { agent.crew = null; agent.bot.chat(String(text).slice(0, 220)); agent.history.add('system', text); next(agent); });
    return undo ? 'Taking that back.' : 'On it.';
}

async function redo(agent, b, message, undo) {
    const { saved } = b, k = w => w.at.join(','), old = new Map(saved.plan.map(w => [k(w), w]));
    let design, plan;
    if (undo) ({ design, plan } = saved.before);
    else {
        const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'), architects = new Architects(JSON.parse(fs.readFileSync(path.join(root, 'config/seats.json'), 'utf8')), { log: console.log });
        const wood = 'birch', house = d => decorate(d, expand(d), { wood, seed: b.name, bush: null }), lay = h => layoutCells(h, new Vec3(...saved.origin), wood), named = cells => cells.map(w => ({ x: w.pos.x, y: w.pos.y, z: w.pos.z, block: w.block, facing: w.facing, half: w.half, axis: w.axis, open: w.open }));
        const idea = { name: saved.design.title || b.name, what: 'a building in a creative world.' }, concept = { style: 'what the picture shows; keep its materials and character' }, was = saved.design, box = [was.plans[0][0].length, was.plans[0].length];
        const before = await portrait(named(lay(house(was))), path.resolve(`bots/${agent.name}/look-old`)), seen = await critique(architects, { images: before, idea, concept, wish: message });
        const r = await designBuilding({ ask: (system, turns) => architects.ask(system, turns, { think: 4000, max: 16000 }), brief: `${idea.name}, ${idea.what}`, extra: `At most ${box[0]} squares wide and ${box[1]} squares deep.`, isBlock: n => mc.getBlockId(n) != null, rich: true, room: box, storeys: was.plans.length, from: { design: was, say: redrawOrder(seen.worst, message) }, log: console.log });
        if (!r || r.problems.length) return `I could not draw a better ${idea.name}, it stays as it is.`;
        design = { ...r.design, title: was.title };
        const now = lay(house(design)), verdict = await better(architects, { before, after: await portrait(named(now), path.resolve(`bots/${agent.name}/look-new`)), idea, wish: message });
        if (!verdict.won) return `I tried, but the old ${idea.name} looks better than the new one, so it stays.`;
        const gone = new Set(lay(house(was)).map(w => `${w.pos.x},${w.pos.y},${w.pos.z}`)), mix = new Map([...old].filter(([key]) => !gone.has(key))); // the ground around it stays
        for (const { pos, ...w } of now) mix.set(`${pos.x},${pos.y},${pos.z}`, { ...w, at: [pos.x, pos.y, pos.z] });
        plan = [...mix.values()];
    }
    const keep = new Set(plan.map(k)), work = [...[...old.values()].filter(w => !keep.has(k(w)) && w.block !== 'air').map(w => ({ at: w.at, block: 'air', phase: -7 })), ...plan].map(({ at, ...w }) => ({ ...w, pos: new Vec3(...at) }));
    fs.writeFileSync(b.file, JSON.stringify({ ...saved, design, plan, before: undo ? null : { design: saved.design, plan: saved.plan, when: Date.now() } }));
    let r = null;
    await agent.actions.runAction('action:build', async () => {
        const bot = agent.bot, physics = bot.physicsEnabled;
        r = await new Flyer(bot, { rate: 20 }).build(work, { halted: () => bot.interrupt_code });
        bot._client.write('abilities', { flags: 0 });
        bot.physicsEnabled = physics;
    }, { timeout: -1 });
    return r ? `${undo ? 'Put back' : 'Improved'}: ${(design.title || b.name)}, ${r.done} of ${r.total} blocks right.` : 'I was called away before I could finish it.';
}

// "expand": another district beside the newest city of this scout, in its style
export function expandTown(agent, wish) {
    if (agent.crew) { later(agent, () => expandTown(agent, wish)); return `They are still busy with ${agent.crew}. The new district comes right after.`; }
    const home = path.join('bots', agent.name, 'towns'), all = fs.existsSync(home) ? fs.readdirSync(home).map(d => path.resolve(home, d)).filter(d => ['grid.json', 'concept.json'].every(f => fs.existsSync(path.join(d, f)))) : [];
    const last = all.sort((a, b) => fs.statSync(path.join(b, 'grid.json')).mtimeMs - fs.statSync(path.join(a, 'grid.json')).mtimeMs)[0];
    if (!last) return 'There is no city of ours here to expand yet.';
    const first = path.basename(last).replace(/_district_\d+$/, ''), parts = all.filter(d => path.basename(d).replace(/_district_\d+$/, '') === first);
    const box = JSON.parse(fs.readFileSync(path.join(last, 'box.json'), 'utf8')), style = fs.existsSync(path.join(last, 'wish.txt')) ? fs.readFileSync(path.join(last, 'wish.txt'), 'utf8') : '';
    return town(agent, `${first} district ${parts.length + 1}`, box.x1 - box.x0 < 150 ? 'village' : 'city', `${wish} (${style})`.slice(0, 500), parts);
}

export function town(agent, name, kind, wish, parts = []) {
    const bot = agent.bot;
    if (bot.game.gameMode !== 'creative') return 'A village or city is only possible in creative mode. In survival, design and build one house at a time.';
    if (agent.crew) return `The crew is still busy with ${agent.crew}.`;
    kind = /city|town|capital|metropol/i.test(kind) ? 'city' : 'village';
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..'), p = bot.entity.position.floored(), dir = path.resolve('bots', agent.name, 'towns', slug(name));
    const crew = spawn(process.execPath, [path.join(root, 'tools/city.mjs'), 'here', slug(name), kind, '--dir', dir, '--relay', '--host', settings.host, '--port', String(settings.port), '--at', String(p.x), String(p.z), '--search', settings.crew?.length ? '12' : '7', '--wish', wish || '', ...(settings.crew?.length ? ['--together', settings.crew.join(','), '--rows', '--haiku', '6', '--taken', standing(dir, parts), ...(parts.length ? ['--next', parts.join(',')] : [])] : ['--crew', kind === 'city' ? '8' : '5'])], { windowsHide: true });
    agent.crew = name;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'wish.txt'), wish || '');
    follow(agent, crew);
    crew.on('exit', code => { agent.crew = null; next(agent); agent.history.add('system', code ? `The crew stopped building ${name} before it was done. Use !buildTown again with the same name to go on.` : `The crew has finished ${name}.`); });
    return `The crew is on its way: they look for good land near here, plan ${kind === 'city' ? 'the streets, the wall and about fifty different buildings (this takes an hour or more)' : 'the streets and about twelve different houses (this takes about ten minutes)'}, and start building. You can do other things meanwhile.`;
}
