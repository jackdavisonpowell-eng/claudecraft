// Build a village or city in a creative world (swarm/world.mjs has to be running).
// Usage: node tools/city.mjs <world> <name> <village|city> [--size 208] [--seed 1] [--at x z] [--wish "..."] [--crew 6] [--rate 14] [--port 55951]
//   --plan    stop after planning (writes plan.json for shot.py, no model, no building)
//   --draw    stop after the drawings
//   --dir d   keep everything in d; --relay prints server commands as "CON ..." for the parent process (the !buildTown command)
//   --together a,b,c   these scouts, already in the world, do the building (building/together.js) instead of a hired crew
//   --next d1,d2   a new district of the city whose earlier parts are kept in these folders: beside them, joined by a street, in the same style
//   --improve "what the owner said"   polish what stands: repairs, parks and benches, the worst looking buildings drawn again. --only 3,7  just these plots; --undo  takes the last one back
//   --improve x --fix   only repairs: what is missing comes back, what does not belong goes. --verify   compares the world with the plan (verify.json)
//   --rows    side streets are filled from two drawings per kind of house, in other materials and mirrored
//   --taken f json list of boxes {x0,x1,z0,z1} where something stands already; --haiku N   N drawings at once from Haiku as well
// Everything is kept in swarm/runs/<world>/towns/<name>, so a second run carries on where the first one stopped.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { parseDesign, expand, show, unreachable } from '../mindcraft/src/agent/building/design.js';
import { layoutCells } from '../mindcraft/src/agent/building/build.js';
import { decorate, rotate, frontDoor } from '../mindcraft/src/agent/building/details.js';
import { survey, rateLand, planTown, settle, fellTrees } from '../mindcraft/src/agent/building/town.js';
import { paletteFor, Architects, imagine, drawFor } from '../mindcraft/src/agent/building/concept.js';
import { Land } from '../mindcraft/src/agent/building/land.js';
import { Site, right } from '../mindcraft/src/agent/building/crew.js';
import { mending } from '../mindcraft/src/agent/building/mend.js';
import { Board, noteOf } from '../mindcraft/src/agent/building/together.js';
import { variant } from '../mindcraft/src/agent/building/rows.js';
import { Flyer } from '../mindcraft/src/agent/building/creative.js';
import { portrait } from '../mindcraft/src/agent/building/look.js';
import { critique, better, order as redrawOrder, streetLife } from '../mindcraft/src/agent/building/polish.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), MC = path.join(ROOT, 'mindcraft');
const need = createRequire(path.join(MC, 'package.json')), mineflayer = need('mineflayer'), Vec3 = need('vec3'), data = need('minecraft-data')('1.21.6');
const has = k => process.argv.includes(k), arg = (k, d, n = 1) => (has(k) ? (n === 1 ? process.argv[process.argv.indexOf(k) + 1] : process.argv.slice(process.argv.indexOf(k) + 1, process.argv.indexOf(k) + 1 + n)) : d);
const [world, name, kind = 'village'] = process.argv.slice(2), city = kind === 'city';
const size = +arg('--size', city ? 208 : 112), seed = arg('--seed', '1'), port = +arg('--port', 55951);
const run = path.join(ROOT, 'swarm/runs', world), dir = path.resolve(arg('--dir', path.join(run, 'towns', name)));
fs.mkdirSync(path.join(dir, 'drawings'), { recursive: true });
const t0 = Date.now(), logfile = path.join(dir, 'log.txt');
const log = m => { const line = `[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`; console.log(line); fs.appendFileSync(logfile, line + '\n'); };
const detail = m => fs.appendFileSync(path.join(dir, 'drawings.log'), m + '\n');
const con = c => { // the server takes this file away several times a second, and others write to it too
    if (has('--relay')) return console.log(`CON ${c}`);
    for (let t = 0; ; t++) try { fs.appendFileSync(path.join(run, 'console.txt'), c + '\n'); return; } catch (err) { if (t > 60) throw err; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); }
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const json = (f, v) => (v === undefined ? (fs.existsSync(path.join(dir, f)) ? JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) : null) : fs.writeFileSync(path.join(dir, f), JSON.stringify(v, null, 1)));

async function join(username, viewDistance) {
    const bot = mineflayer.createBot({ host: arg('--host', '127.0.0.1'), port, username, auth: 'offline', version: '1.21.6', viewDistance, checkTimeoutInterval: 180000 });
    bot.on('error', e => log(`${username}: ${e.message}`));
    bot.on('kicked', r => log(`${username} kicked: ${JSON.stringify(r)}`));
    bot.on('end', () => { bot.ended = true; });
    await new Promise((ok, no) => { bot.once('spawn', ok); bot.once('end', no); });
    bot.physicsEnabled = false;
    return bot;
}
const tp = (bot, y = 150) => async (x, z) => { con(`tp ${bot.username} ${x} ${y} ${z}`); for (let t = 0; t < 100 && Math.hypot(bot.entity.position.x - x, bot.entity.position.z - z) > 3; t++) await sleep(100); };

// ---- 1. the land
const earlier = has('--next') ? arg('--next').split(',').filter(Boolean) : json('parts.json') || [];
if (has('--next')) json('parts.json', earlier);
const parts = earlier.map(d => ({ grid: JSON.parse(fs.readFileSync(path.join(d, 'grid.json'), 'utf8')), concept: JSON.parse(fs.readFileSync(path.join(d, 'concept.json'), 'utf8')) }));
const used = new Map(); // "x,z" in the world -> { use, y } of the earlier parts
for (const { grid: g } of parts) g.cells.forEach(([i, u, y]) => used.set(`${g.x0 + Math.floor(i / g.size)},${g.z0 + i % g.size}`, { use: u, y }));
// beside each part, so far over it that the end of its outermost street lies just inside
const sides = parts.flatMap(({ grid: g }) => [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => {
    const streets = g.cells.filter(([, u]) => u === 1).map(([i, , y]) => ({ x: g.x0 + Math.floor(i / g.size), z: g.z0 + i % g.size, y })), out = p => p.x * dx + p.z * dz;
    const far = Math.max(...streets.map(out)), ends = streets.filter(p => out(p) === far), link = ends[ends.length >> 1], edge = far - 12; // the new land begins here
    return { x: dx ? dx * edge + dx * (size >> 1) : link.x, z: dz ? dz * edge + dz * (size >> 1) : link.z, link };
}));
let land, link = json('link.json');
if (fs.existsSync(path.join(dir, 'land.bin'))) land = Land.load(data.version ? need('prismarine-registry')('1.21.6') : data, path.join(dir, 'land'));
else {
    const eye = await join('surveyor', 12);
    con('gamemode spectator surveyor');
    await sleep(1000);
    const at = arg('--at', null, 2)?.map(Number), [cx, cz] = at || [0, 0];
    const spots = at && !has('--search') ? [[cx, cz]] : Array.from({ length: +arg('--search', 9) || 9 }, (_, i) => { const a = i * 2.4, r = 130 * Math.sqrt(i); return [Math.round(cx + Math.cos(a) * r), Math.round(cz + Math.sin(a) * r)]; });
    let best = null;
    const taken = has('--taken') ? JSON.parse(fs.readFileSync(arg('--taken'), 'utf8')) : [], half = (size >> 1) + 6;
    const free = spots.filter(([x, z]) => !taken.some(b => b.x1 >= x - half && b.x0 <= x + half && b.z1 >= z - half && b.z0 <= z + half));
    for (let k = 1; has('--together') && free.length < 4 && k < 40; k++) { const a = k * 2.4, r = half * 2 + k * 12, x = Math.round(cx + Math.cos(a) * r), z = Math.round(cz + Math.sin(a) * r); if (!taken.some(b => b.x1 >= x - half && b.x0 <= x + half && b.z1 >= z - half && b.z0 <= z + half)) free.push([x, z]); }
    const group = parts.map(p => ({ x0: p.grid.x0, x1: p.grid.x0 + p.grid.size, z0: p.grid.z0, z1: p.grid.z0 + p.grid.size }));
    const over = s => group.reduce((n, b) => n + Math.max(0, Math.min(b.x1, s.x + half) - Math.max(b.x0, s.x - half)) * Math.max(0, Math.min(b.z1, s.z + half) - Math.max(b.z0, s.z - half)), 0);
    const open = sides.filter(s => over(s) < size * size * 0.45 && !taken.some(b => b.x1 >= s.x - half && b.x0 <= s.x + half && b.z1 >= s.z - half && b.z0 <= s.z + half));
    if (parts.length && !open.length) { log('no room left beside the city'); process.exit(2); }
    for (const [x, z, way] of parts.length ? open.map(s => [s.x, s.z, s.link]) : free.length ? free : spots) {
        const l = await Land.read(eye, x - (size >> 1), z - (size >> 1), size, tp(eye)), m = survey((a, b, c) => l.name(a, b, c), l.x0, l.z0, size, (a, b, c) => l.biome(a, b, c)), r = rateLand(m);
        log(`land at ${x}, ${z}: score ${r.score.toFixed(2)}, water ${(r.wet * 100).toFixed(0)}%, slope ${r.steep.toFixed(2)}, ${Object.keys(m.biomes).join(', ')}`);
        if (!best || r.score < best.score) best = { l, score: r.score, way };
    }
    land = best.l;
    if (best.way) json('link.json', link = best.way);
    land.save(path.join(dir, 'land'));
    eye.quit();
}
const nameAt = (x, y, z) => land.name(x, y, z);
const map = survey(nameAt, land.x0, land.z0, size, (x, y, z) => land.biome(x, y, z)), palette = paletteFor(map, arg('--wish', ''));
const here = (x, z) => used.get(`${x},${z}`), oldCells = new Map();
if (used.size) for (let x = 0; x < size; x++) for (let z = 0; z < size; z++) { const c = here(land.x0 + x, land.z0 + z); if (c) oldCells.set(x * size + z, c); }
const town = planTown(map, { kind, seed, palette, old: link && { cells: oldCells, link: { x: link.x - land.x0, z: link.z - land.z0 } } });
const fresh = town.use.map((u, i) => (oldCells.has(i) ? 0 : u)); // what is new here
json('grid.json', { x0: land.x0, z0: land.z0, size, cells: [...fresh].map((u, i) => [i, u, town.level[i]]).filter(c => c[1]) });
if (link) log(town.linked ? `a street joins it to the city at ${link.x}, ${link.z}` : 'no street could be laid to the city');
log(`${name}: ${kind} of ${size} at ${land.x0}, ${land.z0}, ${palette.biome}, heart at ${town.heart.x} ${town.heart.y} ${town.heart.z}; ${town.roads.length} streets, ${town.plots.length} plots (${Object.entries(town.plots.reduce((c, p) => ((c[p.kind] = (c[p.kind] || 0) + 1), c), {})).map(([k, n]) => `${n} ${k}`).join(', ')}), ${town.blocks.length} blocks of groundwork`);

json('box.json', { x0: land.x0, x1: land.x0 + size, z0: land.z0, z1: land.z0 + size });
json('plots.json', town.plots.map(p => ({ id: p.id, kind: p.kind, x0: land.x0 + p.x0, x1: land.x0 + p.x1, z0: land.z0 + p.z0, z1: land.z0 + p.z1, y: p.y, front: p.front })));
const site = new Site({ log });
const felled = fellTrees(nameAt, map, fresh);
site.add(felled, 'ground');
site.add(town.blocks, 'ground');

const drawn = new Map(); // plot id -> design
const place = plot => {
    const d = drawn.get(plot.id), raw = expand(d), door = frontDoor(d, unreachable(d, false).reached), order = ['north', 'east', 'south', 'west'];
    const turns = door ? order.indexOf(plot.front) - order.indexOf(door.facing) : 0;
    const house = rotate(decorate(d, raw, { wood: palette.wood, seed: `${name}${plot.id}`, bush: palette.bush }), turns);
    let turned = door;
    if (door) { let { x, z } = door, depth = raw.depth, width = raw.width; for (let n = 0; n < ((turns % 4) + 4) % 4; n++) { [x, z] = [depth - 1 - z, x]; [width, depth] = [depth, width]; } turned = { x, z, facing: plot.front }; }
    const { origin, ground } = settle(map, town, plot, house, turned, palette), owner = `plot ${plot.id}`;
    site.add(ground, owner);
    const work = layoutCells(house, origin, palette.wood), ahead = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };
    site.add(work, owner);
    for (const w of work) if (/bed$/.test(w.block)) site.want.delete(`${w.pos.x + ahead[w.facing][0]},${w.pos.y},${w.pos.z + ahead[w.facing][1]}`); // the other half of the bed
    for (const w of work) if (/(?<!trap)door$/.test(w.block)) site.want.delete(`${w.pos.x},${w.pos.y + 1},${w.pos.z}`); // and of the door: "air" there breaks it
    return owner;
};
for (const plot of town.plots) { const f = path.join(dir, 'drawings', `${plot.id}.txt`); if (fs.existsSync(f)) { drawn.set(plot.id, parseDesign(fs.readFileSync(f, 'utf8'))); place(plot); } }
const polished = () => (json('polish.json') || []).map(({ x, y, z, ...w }) => ({ ...w, pos: new Vec3(x, y, z) }));
site.add(polished(), 'polish');
if (has('--verify')) { // what really stands there, against the plan: verify.json
    const eye = await join('surveyor', 12);
    con('gamemode spectator surveyor');
    await sleep(800);
    const now = await Land.read(eye, land.x0, land.z0, size, tp(eye)), sum = {}, extra = [], doors = [];
    now.save(path.join(dir, 'now'));
    eye.quit();
    for (const [k, w] of site.want) {
        const [x, y, z] = k.split(',').map(Number), b = now.name(x, y, z) || 'air', o = sum[w.owner] ||= { total: 0, gone: 0, other: 0, left: 0, seen: {} }, want = w.block;
        o.total++;
        if (b === want || (want === 'bed' && /_bed$/.test(b)) || (/^(dirt|grass_block|dirt_path|farmland)$/.test(want) && /^(dirt|grass_block|dirt_path|farmland)$/.test(b)) || (want === 'air' && /water|grass$|fern|vine/.test(b)) || w.any) continue;
        if (/(?<!trap)door$/.test(want)) doors.push([x, y, z, want, w.facing]);
        if (want === 'air') o.left++; else if (b === 'air') o.gone++; else o.other++;
        o.seen[`${want}>${b}`] = (o.seen[`${want}>${b}`] || 0) + 1;
    }
    for (let x = land.x0; x < land.x0 + size; x++) for (let z = land.z0; z < land.z0 + size; z++) for (let y = 50; y < 200; y++) { const b = now.name(x, y, z), was = land.name(x, y, z); if (b && b !== was && !site.want.has(`${x},${y},${z}`) && !/grass|fern|vine|leaves|water|flower|bush|dirt|log|stone$|cocoa|bamboo|melon/.test(b)) extra.push([x, y, z, b]); }
    json('verify.json', { sum, extra, doors });
    for (const [o, v] of Object.entries(sum).sort((a, b) => (b[1].gone + b[1].other + b[1].left) / b[1].total - (a[1].gone + a[1].other + a[1].left) / a[1].total).slice(0, 14)) console.log(o, v.total, 'gone', v.gone, 'other', v.other, 'left over', v.left, Object.entries(v.seen).sort((a, b) => b[1] - a[1]).slice(0, 4).map(e => e.join(' ')).join(', '));
    console.log('blocks that belong to nothing:', extra.length);
    process.exit(0);
}
if (has('--plan')) { log(`picture: ${land.picture(path.join(dir, 'plan.json'), [...site.want.values()])} blocks to see`); process.exit(0); }

// ---- 2. the ideas and the drawings, on every model seat at once
const seats = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'seats.json'), 'utf8'));
if (has('--nolocal')) seats.length = 0;
if (+arg('--haiku', 0)) seats.push({ name: 'haiku', claude: true, model: 'claude-haiku-5-5', lanes: +arg('--haiku') });
const architects = new Architects(seats, { log });

// bare earth grows over
function regrow() {
    for (let x = land.x0; x < land.x0 + size; x++) for (let z = land.z0; z < land.z0 + size; z++) {
        let touched = false;
        for (let y = 169; y > 45; y--) {
            const w = site.want.get(`${x},${y},${z}`), b = w ? (w.block === 'air' ? null : w.block) : land.name(x, y, z);
            touched ||= !!w;
            if (!b || /grass$|fern|flower|bush|_leaves$/.test(b) && b !== 'grass_block') continue;
            if (touched && b === 'dirt') site.add([{ pos: new Vec3(x, y, z), block: 'grass_block', phase: 2 }], 'ground');
            break;
        }
    }
}

async function hire() { // the scouts of the crew, with a board to take jobs from
    const names = arg('--together').split(','), eye = await join('inspector', 6);
    con('gamemode creative inspector');
    await tp(eye, town.heart.y + 30)(town.heart.x, town.heart.z);
    site.flyers = [new Flyer(eye, { rate: 14 })];
    const board = new Board(site, { log, name: (json('concept.json') || {}).name || name.replace(/_/g, ' '), note: path.join(MC, 'bots', noteOf(names)), crew: names, rate: +arg('--rate', 20), mend: work => mending(work).forEach(con) });
    await board.open();
    return { board, eye };
}

async function improve() {
    const concept = json('concept.json'), say = arg('--improve', ''), only = arg('--only', '').split(',').filter(Boolean).map(Number), isBlock = b => !!data.blocksByName[b], file = p => path.join(dir, 'drawings', `${p.id}.txt`), store = path.join(dir, 'before');
    const assemble = () => { // everything as the drawings say now
        site.want.clear();
        site.add(felled, 'ground');
        site.add(town.blocks, 'ground');
        for (const p of town.plots) if (drawn.has(p.id)) place(p);
        site.add(polished(), 'polish');
        regrow();
    };
    assemble();
    const change = (old, label) => { // only what is different, and what is gone gives its place back to the land
        const work = [], same = (a, b) => a && a.block === b.block && a.facing === b.facing && a.half === b.half && a.axis === b.axis;
        for (const [k, w] of site.want) if (!same(old.get(k), w)) work.push(w);
        for (const [k, o] of old) if (!site.want.has(k)) { const was = land.name(o.pos.x, o.pos.y, o.pos.z); work.push({ pos: o.pos, block: was && isBlock(was) && was !== 'water' ? was : 'air', phase: -7 }); }
        if (work.length) site.job({ kind: 'building', name: label, work });
        return work.length;
    };
    const snaps = () => (fs.existsSync(store) ? fs.readdirSync(store).map(Number).sort((a, b) => a - b) : []);
    if (has('--undo') && !snaps().length) { log('DONE: nothing to take back here'); return; }
    const { board, eye } = await hire();
    const finish = async text => { await site.settled(); site.open = false; await board.close(); eye.quit(); await sleep(500); log(`DONE: ${text}`); };
    if (has('--undo')) {
        const n = snaps().at(-1), from = path.join(store, String(n)), old = new Map(site.want);
        for (const f of fs.readdirSync(from)) if (f === 'polish.json') fs.copyFileSync(path.join(from, f), path.join(dir, f)); else fs.copyFileSync(path.join(from, f), path.join(dir, 'drawings', f));
        for (const p of town.plots) if (fs.existsSync(file(p))) drawn.set(p.id, parseDesign(fs.readFileSync(file(p), 'utf8')));
        assemble();
        const blocks = change(old, 'taking it back');
        await finish(`the last improvement is taken back, ${blocks} blocks`);
        fs.renameSync(from, path.join(dir, `undone-${Date.now()}`));
        return;
    }
    if (has('--fix')) {
        const found = (json('verify.json') || { extra: [] }).extra.filter(([, , , b]) => !/_(bed|door)$|torch/.test(b));
        for (const [x, y, z] of found) site.add([{ pos: new Vec3(x, y, z), block: land.name(x, y, z) && isBlock(land.name(x, y, z)) && land.name(x, y, z) !== 'water' ? land.name(x, y, z) : 'air', phase: -7 }], 'junk');
        for (const j of site.tiles()) site.job({ ...j, tries: 3 });
        await finish(`repaired, ${found.length} blocks that did not belong are gone, ${site.placed} placed or dug`);
        return;
    }
    const snap = path.join(store, String((snaps().at(-1) || 0) + 1));
    fs.mkdirSync(snap, { recursive: true });
    for (const p of town.plots) if (fs.existsSync(file(p))) fs.copyFileSync(file(p), path.join(snap, `${p.id}.txt`));
    fs.writeFileSync(path.join(snap, 'polish.json'), JSON.stringify(json('polish.json') || []));
    // 1. repairs: every block that is not as planned
    if (!only.length) for (const j of site.tiles()) site.job({ ...j, tries: 2 });
    const strays = only.length ? null : json('strays.json'); // [[x, y, z]] of something that was begun in the middle of the city and has to go
    if (strays) {
        site.job({ kind: 'ground', name: 'clearing away', work: strays.filter(([x, y, z]) => !site.want.has(`${x},${y},${z}`)).map(([x, y, z]) => { const was = land.name(x, y, z); return { pos: new Vec3(x, y, z), block: was && isBlock(was) && was !== 'water' ? was : 'air', phase: was ? -6 : -7 }; }) });
        fs.renameSync(path.join(dir, 'strays.json'), path.join(dir, `strays-${Date.now()}.json`));
    }
    const repaired = site.settled().then(() => { if (!only.length) log(`repairs: ${site.placed} blocks put right`); }); // the rest waits for it, or a late repair puts old blocks into a new building
    // 2. life in the streets
    if (!only.length && !(json('polish.json') || []).length) {
        const old = new Map(site.want), busy = (x, y, z) => [1, 2, 3].some(k => { const w = site.want.get(`${x},${y + k},${z}`), b = w ? w.block : land.name(x, y + k, z); return b && b !== 'air' && !(!w && /_(leaves|log)$|vine|cocoa/.test(b)) && !/grass$|fern|flower|bush|poppy|dandelion|bluet|tulip|daisy|allium/.test(b); });
        await repaired;
        const life = streetLife(map, { ...town, use: town.use }, palette, { busy, seed: +seed });
        const trees = fellTrees(nameAt, map, town.use.map((u, i) => (life.cells.has(i) ? 2 : 0))).filter(w => !site.want.has(`${w.pos.x},${w.pos.y},${w.pos.z}`)); // whole trees, not the half that is in the way
        json('polish.json', [...trees.map(w => ({ ...w, pos: undefined, x: w.pos.x, y: w.pos.y, z: w.pos.z })), ...life.blocks]);
        assemble();
        log(`${life.parks} small parks and ${life.benches} benches, ${change(old, 'parks and benches')} blocks`);
    }
    // 3. the buildings: look, say what is worst, draw again, keep it only if it looks better
    const picture = async (d, tag) => portrait([...decorate(d, expand(d), { wood: palette.wood, seed: name, bush: palette.bush }).cells.values()].map(c => ({ ...c, block: { door: `${palette.wood}_door`, planks: `${palette.wood}_planks`, log: `${palette.wood}_log`, stairs: `${palette.wood}_stairs`, slab: `${palette.wood}_slab`, fence: `${palette.wood}_fence`, trapdoor: `${palette.wood}_trapdoor`, bed: 'white_bed' }[c.block] || c.block })), path.join(dir, `look-${tag}`));
    const great = p => /landmark|large/.test(p.kind), all = town.plots.filter(p => drawn.has(p.id) && concept.buildings[p.id]), seen = [];
    const look = only.length ? all.filter(p => only.includes(p.id)) : [...all.filter(great), ...all.filter(p => !great(p)).sort((a, b) => (a.id * 7919) % 101 - (b.id * 7919) % 101).slice(0, 10)];
    await Promise.all(look.map(async p => { try { const images = await picture(drawn.get(p.id), p.id); seen.push({ p, images, ...await critique(architects, { images, idea: concept.buildings[p.id], concept, wish: only.length ? say : '' }) }); } catch (err) { log(`plot ${p.id}: no picture (${err.message.slice(0, 120)})`); } }));
    const worst = seen.sort((a, b) => a.score - b.score).slice(0, only.length || 10);
    log(`looked at ${seen.length} buildings, scores ${seen.map(q => q.score).join(' ')}; working on ${worst.length}`);
    let won = 0;
    await Promise.all(worst.map(async ({ p, images, score, worst: bad }) => {
        const idea = concept.buildings[p.id], now = drawn.get(p.id);
        const r = await drawFor(architects, { plot: p, idea, concept, palette, refs: [], isBlock, from: { design: now, say: redrawOrder(bad, only.length ? say : '') }, log: m => detail(`--- improve ${p.id} ${idea.name}: ${m}`) }).catch(() => null);
        if (!r || r.problems.length) { log(`${idea.name}: stays, the new drawing was not good enough`); return; }
        if (palette.theme) r.design.details = (r.design.details || []).filter(x => x === 'ceiling');
        r.design.title = idea.name;
        const verdict = await picture(r.design, `${p.id}-new`).then(after => better(architects, { before: images, after, idea, wish: only.length ? say : '' })).catch(err => ({ won: false, why: err.message }));
        if (!verdict.won) { log(`${idea.name} (${score}): stays, the old one looks better. ${verdict.why}`); return; }
        await repaired;
        const old = new Map(site.want);
        fs.writeFileSync(file(p), show(r.design));
        drawn.set(p.id, r.design);
        assemble();
        log(`${idea.name} (${score}): ${bad[0]?.slice(0, 110)} | ${change(old, idea.name)} blocks`);
        won++;
    }));
    for (const f of fs.readdirSync(dir)) if (/^look-.*\.(png|json)$/.test(f)) fs.rmSync(path.join(dir, f));
    await finish(`${won} of ${worst.length} buildings made better${only.length ? '' : ', everything checked for missing blocks'}`);
}

if (has('--improve')) { await improve(); process.exit(0); }

async function design(onReady) {
    let concept = json('concept.json');
    if (!concept) { concept = await imagine(architects, { kind, palette, town, map, isBlock: b => !!data.blocksByName[b], wish: arg('--wish', ''), log, known: parts.length ? { ...parts[0].concept, names: parts.flatMap(p => Object.values(p.concept.buildings).map(b => b.name)) } : null }); concept.buildings = Object.fromEntries(concept.buildings); json('concept.json', concept); }
    const files = fs.existsSync(path.join(MC, 'blueprints')) ? fs.readdirSync(path.join(MC, 'blueprints')) : [], style = palette.land === 'snowy' ? 'snowy' : palette.land === 'sandy' ? 'desert' : palette.land === 'dry grassland' ? 'savanna' : /conifer/.test(palette.land) ? 'taiga' : 'plains';
    const homes = files.filter(f => f.startsWith(style));
    let left = town.plots.filter(p => !drawn.has(p.id)).length, failed = 0;
    const keep = (plot, idea, d) => { d.title = idea.name; drawn.set(plot.id, d); fs.writeFileSync(path.join(dir, 'drawings', `${plot.id}.txt`), show(d)); };
    const rows = p => has('--rows') && /town house|narrow house|cottage/.test(p.kind), models = {}; // kind -> the plots whose drawing the others of that kind share
    for (const p of town.plots.filter(rows)) if ((models[p.kind] ||= []).length < 2) models[p.kind].push(p);
    const isModel = p => rows(p) && models[p.kind].includes(p), waiting = town.plots.filter(p => rows(p) && !isModel(p) && !drawn.has(p.id)), used = new Map(), ideaOf = p => concept.buildings[p.id];
    const fill = (kind, all = false) => { // every open plot of this kind gets the drawing that stands least often close by; before all drawings are in, each gives only its share
        const from = models[kind].filter(p => drawn.has(p.id)), open = [...(all ? models[kind] : []), ...waiting].filter(p => p.kind === kind && !drawn.has(p.id) && ideaOf(p)), share = Math.ceil(waiting.filter(p => p.kind === kind).length / models[kind].length);
        for (const plot of !from.length ? [] : all ? open : open.slice(0, share)) {
            const near = m => (used.get(m.id) || []).filter(q => Math.hypot(q.x0 - plot.x0, q.z0 - plot.z0) < 30).length * 10 + (used.get(m.id) || []).length;
            const m = [...from].sort((a, b) => near(a) - near(b))[0], n = (used.get(m.id) || []).length, d = variant(drawn.get(m.id), ideaOf(m).palette, ideaOf(plot).palette, { mirror: n % 2 === 0, isBlock: b => !!data.blocksByName[b] });
            used.set(m.id, [...(used.get(m.id) || []), plot]);
            keep(plot, ideaOf(plot), d);
            left--;
            onReady(plot);
        }
    };
    const todo = town.plots.filter(p => !drawn.has(p.id) && !waiting.includes(p)).sort((a, b) => isModel(b) - isModel(a)); // the row houses first: each of them fills a street
    for (const kind of Object.keys(models)) if (models[kind].every(p => drawn.has(p.id))) fill(kind, true);
    const open = Object.fromEntries(Object.entries(models).map(([k, l]) => [k, l.filter(p => !drawn.has(p.id)).length]));
    await Promise.all(todo.map(async plot => { try { await draw(plot); } finally { if (isModel(plot)) { const last = !--open[plot.kind]; if (last || drawn.has(plot.id)) fill(plot.kind, last); } } }));
    // no holes in the city: where nothing good came out, the biggest drawing that fits goes up once more in other materials
    for (const plot of town.plots.filter(p => !drawn.has(p.id) && ideaOf(p))) {
        const fits = town.plots.filter(p => drawn.has(p.id)).map(p => ({ p, d: drawn.get(p.id) })).filter(({ d }) => d.plans[0][0].length <= plot.w - 2 && d.plans[0].length <= plot.d - 2);
        const { p, d } = fits.sort((a, b) => b.d.plans[0].length * b.d.plans[0][0].length * b.d.plans.length - a.d.plans[0].length * a.d.plans[0][0].length * a.d.plans.length)[0] || {};
        if (!d) continue;
        log(`plot ${plot.id} ${ideaOf(plot).name}: takes after ${d.title}`);
        keep(plot, ideaOf(plot), variant(d, ideaOf(p).palette, ideaOf(plot).palette, { mirror: true, isBlock: b => !!data.blocksByName[b] }));
        onReady(plot);
    }
    async function draw(plot) {
        const idea = concept.buildings[plot.id];
        if (!idea) { left--; return; }
        const refs = plot.kind === 'landmark' || palette.theme ? [] : homes.sort(() => Math.random() - 0.5).slice(0, 2).map(f => fs.readFileSync(path.join(MC, 'blueprints', f), 'utf8'));
        const t = Date.now();
        const tryOnce = () => drawFor(architects, { plot, idea, concept, palette, refs, isBlock: b => !!data.blocksByName[b], others: () => [...drawn.values()], log: m => detail(`--- plot ${plot.id} ${idea.name}: ${m}`) }).catch(err => (log(`plot ${plot.id}: ${err.message}`), null));
        let r = await tryOnce();
        if (!r || r.problems.length) { log(`plot ${plot.id} ${idea.name}: starting over (${r?.problems[0]?.slice(0, 90)})`); r = await tryOnce(); }
        left--;
        if (!r || r.problems.length) { failed++; log(`plot ${plot.id} ${idea.name}: not good enough after ${r?.tries} tries (${r?.problems[0]?.slice(0, 140)}), ${left} to go`); return; }
        if (palette.theme) r.design.details = (r.design.details || []).filter(x => x === 'ceiling');
        else if (/gable|hip/.test(r.design.roof.style) && !r.design.details?.length) r.design.details = ['shutters'];
        keep(plot, idea, r.design);
        log(`plot ${plot.id} ${idea.name}: ${r.design.plans[0][0].length}x${r.design.plans[0].length}, ${r.design.plans.length} storeys, ${r.tries} ${r.tries === 1 ? 'try' : 'tries'}, ${left} to go`);
        onReady(plot);
    }
    log(`drawings done: ${drawn.size} buildings, ${failed} failed. ${architects.seats.map(s => `${s.name}: ${s.calls} answers, ${s.tokens} tokens, ${(s.tokens / (s.ms / 1000) || 0).toFixed(0)}/s`).join('; ')}`);
}
if (has('--draw')) { await design(place); log(`picture: ${land.picture(path.join(dir, 'plan.json'), [...site.want.values()])}`); process.exit(0); }

// ---- 3. the building
const already = [...drawn.keys()], crew = [];
const together = has('--together') ? arg('--together').split(',') : null;
let board = null;
if (together) { const eye = await join('inspector', 6); con('gamemode creative inspector'); await tp(eye, town.heart.y + 30)(town.heart.x, town.heart.z); site.flyers = [new Flyer(eye, { rate: 14 })]; crew.push(eye); for (const n of together) { con(`tp ${n} ${town.heart.x + Math.round(Math.random() * 16 - 8)} ${town.heart.y + 14} ${town.heart.z + Math.round(Math.random() * 16 - 8)}`); await sleep(400); } }
else for (let n = 1; n <= +arg('--crew', 6); n++) { const bot = await join(`builder_${n}`, 5); con(`gamemode creative builder_${n}`); await tp(bot, town.heart.y + 12)(town.heart.x + n * 2, town.heart.z); crew.push(bot); }
await sleep(3000);
for (const j of site.tiles(w => w.owner === 'ground')) site.job(j);
for (const id of already) site.job({ kind: 'building', name: drawn.get(id).title, work: site.ownedBy(`plot ${id}`) });
if (together) { board = new Board(site, { log, name: (json('concept.json') || {}).name || name.replace(/_/g, ' '), note: path.join(MC, 'bots', noteOf(together)), crew: together, rate: +arg('--rate', 20), mend: work => mending(work).forEach(con) }); await board.open(); }
const working = together ? [] : crew.map(bot => site.work(bot, { rate: +arg('--rate', 14) }));
const beat = setInterval(() => log(`${site.placed} blocks placed or dug, ${site.jobs.length} jobs waiting, ${board ? board.workers : crew.filter(b => !b.ended).length} builders`), 60000);
await design(plot => { const owner = place(plot); site.job({ kind: 'building', name: drawn.get(plot.id).title, work: site.ownedBy(owner) }); });
await site.settled();
regrow();
for (let n = 0; n < 3; n++) {
    const f = site.flyers.find(q => !q.bot.ended), wet = [];
    for (const [ox, oz] of size > 240 ? [[0, 0], [-90, -90], [-90, 90], [90, -90], [90, 90]] : [[0, 0]]) {
    await f.flyTo(new Vec3(town.heart.x + ox, town.heart.y + 30, town.heart.z + oz));
    for (const p of f.bot.findBlocks({ matching: b => b.name === 'water' && b.metadata === 0, maxDistance: 90, count: 3000 })) if (p.x >= land.x0 && p.z >= land.z0 && p.x < land.x0 + size && p.z < land.z0 + size && p.y > 45 && land.name(p.x, p.y, p.z) !== 'water' && site.want.get(`${p.x},${p.y},${p.z}`)?.block !== 'water') wet.push(p);
    }
    if (wet.length) log(`${wet.length} springs of loose water to stop`);
    for (const p of wet) { if (!f.near(p)) await f.flyTo(p.offset(0.5, 2.2, 0.5)); f.put({ pos: p, block: 'stone' }); await sleep(40); } // all plugged first, or neighbours fill each other up again
    for (const p of [...wet].reverse()) { if (!f.near(p)) await f.flyTo(p.offset(0.5, 2.2, 0.5)); f.break(p); await sleep(40); }
    log(`checking everything against the plan (${n + 1})`); for (const j of site.tiles()) site.job({ ...j, tries: 2 }); await sleep(1000); await site.settled();
    if (n && site.results.slice(-site.tiles().length).reduce((s, r) => s + r.wrong - r.total * 0.004, 0) < 0) break; } // as good as it gets
const why = {}; for (const w of site.results.slice(-site.tiles().length).flatMap(r => r.why || [])) why[w] = (why[w] || 0) + 1;
log(`not as planned: ${JSON.stringify(Object.entries(why).sort((a, b) => b[1] - a[1]).slice(0, 25))}`);
const last = site.results.slice(-site.tiles().length), total = last.reduce((s, r) => s + r.total, 0), wrong = last.reduce((s, r) => s + r.wrong, 0);
site.open = false;
await Promise.all(working);
if (board) await board.close();
clearInterval(beat);
log(`DONE: ${drawn.size} buildings, ${total - wrong} of ${total} blocks as planned, ${site.placed} placed`);
crew.forEach(b => b.quit());
await sleep(500);
process.exit(0);
