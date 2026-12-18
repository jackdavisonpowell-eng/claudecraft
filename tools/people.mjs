// People for a town that stands, planned (tools/city.mjs) or a project of parts (tools/project.mjs): a bed, work, a day and something to say for everybody. They live in a data pack, so they
// carry on by themselves. Usage: node tools/people.mjs <world> <town dir> --port N [--most 90] [--new] [--look] [--remove]
//   again   the same people with the same names, placed anew after the town has changed. --new invents other people, --remove takes all of them away
//   --look  changes nothing: says building by building who would live and work there, and what cannot be walked to
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { Land } from '../mindcraft/src/agent/building/land.js';
import { Walk } from '../mindcraft/src/agent/building/walk.js';
import { settlePeople, DOES } from '../mindcraft/src/agent/building/people.js';
import { wordsFor } from '../mindcraft/src/agent/building/people_words.js';
import { machineOf } from '../mindcraft/src/agent/building/machines/index.js';
import { writePack } from '../mindcraft/src/agent/building/people_pack.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), MC = path.join(ROOT, 'mindcraft'), need = createRequire(path.join(MC, 'package.json')), mineflayer = need('mineflayer'), data = need('minecraft-data')('1.21.6');
const has = k => process.argv.includes(k), arg = (k, d) => (has(k) ? process.argv[process.argv.indexOf(k) + 1] : d), [world, where] = process.argv.slice(2), dir = path.resolve(where), town = path.basename(dir), t0 = Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms));
const run = path.join(ROOT, 'swarm/runs', world), packs = path.join(run, 'world/datapacks'), home = path.join(run, 'people', town), ns = `folk_${town.toLowerCase().replace(/[^a-z0-9_]/g, '_')}`;
fs.mkdirSync(home, { recursive: true });
const log = m => { const line = `[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`; console.log(line); fs.appendFileSync(path.join(home, 'log.txt'), line + '\n'); };
const con = c => { // the server takes this file away several times a second, and others write to it too
    for (let t = 0; ; t++) try { fs.appendFileSync(path.join(run, 'console.txt'), c + '\n'); return; } catch (err) { if (t > 60) throw err; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); }
};
const serverlog = path.join(run, 'server.log'), read = f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const answer = async (c, re, ms = 8000) => { const from = fs.statSync(serverlog).size; con(c); for (let t = 0; t < ms; t += 200) { await sleep(200); const m = fs.readFileSync(serverlog).subarray(from).toString('utf8').match(re); if (m) return m; } return null; };
const surely = async (c, re, ms) => (await answer(c, re, ms)) || answer(c, re, ms); // a line can get lost when two write at the same moment
const count = async () => { const m = await surely(`execute if entity @e[type=villager,tag=${ns}]`, /Test passed(?:, count: (\d+))?|Test failed/); return m ? Number(m[1] || (/passed/.test(m[0]) ? 1 : 0)) : -1; };

// what both kinds of town have in common: { name, style, x0, z0, size, plots, buildings, street, heart, round }
function townFrom() {
    if (!fs.existsSync(path.join(dir, 'spec.json'))) {
        const grid = read('grid.json'), concept = read('concept.json'), use = new Map(grid.cells.filter(c => c[1] === 1 || c[1] === 3).map(c => [c[0], c])), square = grid.cells.filter(c => c[1] === 3), mean = f => square.reduce((s, c) => s + f(c[0]), 0) / square.length;
        return { name: concept.name, style: concept.style, x0: grid.x0, z0: grid.z0, size: grid.size, plots: read('plots.json'), buildings: concept.buildings, street: (x, z) => use.get((x - grid.x0) * grid.size + z - grid.z0)?.[2] ?? null, ...(square.length && { heart: { x: grid.x0 + mean(i => Math.floor(i / grid.size)), z: grid.z0 + mean(i => i % grid.size) }, round: Math.sqrt(square.length / Math.PI) + 1 }) };
    }
    const spec = read('spec.json'), at = read('place.json'), parts = spec.parts.map((p, i) => ({ ...p, id: i + 1, size: p.machine ? machineOf(p)?.size || p.size : p.size })), RIM = 6, W = Math.max(...parts.map(p => p.at[0] + p.size[0])), D = Math.max(...parts.map(p => p.at[1] + p.size[2]));
    const built = parts.filter(p => p.machine || p.size[1] > 4), plots = built.map(p => ({ id: p.id, kind: p.star ? 'landmark' : 'building', machine: p.machine, x0: at.x + p.at[0], x1: at.x + p.at[0] + p.size[0] - 1, z0: at.z + p.at[1], z1: at.z + p.at[1] + p.size[2] - 1, y: (p.base ?? at.y) + (p.y || 0), y1: (p.base ?? at.y) + (p.y || 0) + p.size[1] }));
    return { name: spec.name, style: spec.style || '', x0: at.x - RIM, z0: at.z - RIM, size: Math.max(W, D) + 2 * RIM, plots, loose: true, wild: !!at.wild, buildings: Object.fromEntries(built.map(p => [p.id, { name: p.name, what: p.what || p.use || '', rooms: '' }])), heart: { x: at.x + W / 2, z: at.z + D / 2 }, round: Math.max(14, Math.min(W, D) * 0.35),
        street: (x, z) => (x < at.x || z < at.z || x >= at.x + W || z >= at.z + D || plots.some(p => x >= p.x0 && x <= p.x1 && z >= p.z0 && z <= p.z1) ? null : at.y) }; // everything between the buildings
}
const place = townFrom(), mid = [place.x0 + (place.size >> 1), place.z0 + (place.size >> 1)];
let eye;
const enter = async () => {
    eye = mineflayer.createBot({ host: arg('--host', '127.0.0.1'), port: +arg('--port', 55951), username: `surveyor${process.pid % 10000}`, auth: 'offline', version: '1.21.6', viewDistance: 12, checkTimeoutInterval: 180000 });
    eye.on('error', e => log(e.message));
    await new Promise((ok, no) => { eye.once('spawn', ok); eye.once('end', no); });
    eye.physicsEnabled = false;
    con(`gamemode spectator ${eye.username}`);
    await sleep(800);
};
await enter();
const goTo = async (x, z) => { con(`tp ${eye.username} ${x} 150 ${z}`); for (let t = 0; t < 100 && Math.hypot(eye.entity.position.x - x, eye.entity.position.z - z) > 3; t++) await sleep(100); };
const done = async code => { eye.quit(); await sleep(400); process.exit(code); };

if (has('--remove')) {
    await goTo(...mid);
    const pack = path.join(packs, ns), before = await count();
    if (!fs.existsSync(pack)) { log(`DONE: nobody lives in ${town}`); await done(0); }
    await sleep(5000); // everybody has to be in sight
    for (let t = 0; t < 6; t++) { await surely(`function ${ns}:leave`, new RegExp(`function ${ns}:leave`)); await sleep(1500); if (!(await count())) break; }
    const left = await count();
    if (left) { log(`DONE: ${left} would not leave, nothing else was changed`); await done(1); }
    for (const o of fs.readFileSync(path.join(home, 'objectives.txt'), 'utf8').split('\n').filter(Boolean)) con(`scoreboard objectives remove ${o}`);
    con(`data remove storage ${ns}:m a`);
    fs.rmSync(pack, { recursive: true, force: true });
    await surely('reload', /Loaded \d+ advancements/, 20000);
    log(`DONE: ${before} people have moved out of ${place.name}`);
    await done(0);
}

const land = await Land.read(eye, place.x0, place.z0, place.size, goTo);
eye.quit(); // thinking and writing take a while, nobody has to hang in the sky for that
log(`${place.name} is read`);
const walk = new Walk(land), plan = settlePeople(walk, place, { most: +arg('--most', 90), seed: town, log });
if (!plan.people.length) { log('DONE: nothing here can be walked into from the street and has a bed, so nobody can live here'); process.exit(2); }

if (has('--look')) {
    for (const p of place.plots) { const h = plan.houses.get(p.id), b = place.buildings[p.id]; console.log(`${p.id} ${b?.name}${p.machine ? ` (${p.machine}${h?.root ? ` inside of ${h.root.name}` : ''})` : ''}: ${h ? `${h.indoor.length} squares to walk${h.open ? ' in the open' : ' inside'}, ${h.beds.length} beds; ${plan.people.filter(q => q.house === h).length} live, ${plan.people.filter(q => (q.at || q.house) === h && !/child|watch|vendor/.test(q.role)).length} work there` : 'NOBODY CAN GET IN from the street'}`); }
    process.exit(0);
}

// ---- who they are. The same town keeps its people, also when it is settled again
const file = path.join(home, 'people.json'), old = !has('--new') && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null, keyOf = p => `${p.house.id ?? p.house} ${p.slot} ${p.role}`, known = new Map((old?.people || []).map(p => [keyOf(p), p.words]));
const strangers = plan.people.filter(p => !known.has(keyOf(p))), fresh = strangers.length ? await wordsFor(strangers, place, { isItem: i => !!data.itemsByName[i], log }) : null, news = old?.news?.length ? old.news : fresh?.news || [];
const words = plan.people.map(p => known.get(keyOf(p)) || fresh.words[strangers.indexOf(p)]);
const snow = /snow|frozen|ice/, biome = Object.entries(Object.values(land.biomes).reduce((c, b) => ((c[b] = (c[b] || 0) + 1), c), {})).sort((a, b) => b[1] - a[1])[0]?.[0] || 'plains', type = ['jungle', 'desert', 'savanna', 'swamp', 'taiga'].find(b => biome.includes(b)) || (snow.test(biome) ? 'snow' : 'plains');
const made = await writePack(packs, ns, plan, words, { news, type });
fs.writeFileSync(path.join(home, 'objectives.txt'), made.objectives.join('\n'));
const spot = i => { const s = plan.spots[i], n = walk.nodes[s.cell]; return { id: i, at: s.bed ? [s.bed[0] + 0.5, s.bed[1] + 0.6, s.bed[2] + 0.5] : s.seat ? [s.seat[0] + 0.5, s.seat[1] - 0.2, s.seat[2] + 0.5] : [n.x + 0.5, n.h, n.z + 0.5], house: s.house, what: s.bed ? 'bed' : s.seat ? 'seat' : s.thing || 'place' }; };
fs.writeFileSync(file, JSON.stringify({ town: place.name, ns, news, people: plan.people.map((p, i) => ({ id: p.id, house: p.house.id, home: p.house.name, slot: p.slot, role: p.role, works: p.at?.name || (p.stall ? 'a stall on the square' : p.role === 'watch' ? 'the streets' : p.house.name), day: p.day.map(d => ({ ...d, does: DOES[d.does], go: d.go.map(g => spot(g[0])) })), words: words[i] })) }, null, 1));
log(`${made.files} functions, ${made.lines} lines, ${made.doors} doors${made.lost.length ? `, ${made.lost.length} ways not found` : ''}`);

// ---- in they go
await enter();
await goTo(...mid); // every place has to be in sight
await sleep(4000);
const ready = await surely('reload', /Loaded \d+ advancements|Failed to|Couldn't load/, 30000);
await sleep(1500);
await surely(`function ${ns}:move_in`, new RegExp(`function ${ns}:move_in`));
await sleep(2500);
const errors = fs.readFileSync(serverlog, 'utf8').slice(-20000).split('\n').filter(l => l.includes(ns) && /fail|error|couldn't|whilst/i.test(l)), n = await count(), clock = await surely('gamerule doDaylightCycle', /doDaylightCycle is currently set to: (\w+)/);
if (!ready || errors.length) log(`the server says: ${(errors[0] || 'nothing to the reload').slice(0, 300)}`);
log(`DONE: ${n} of ${plan.people.length} people live in ${place.name} now: ${words.slice(0, 3).map(w => `${w.name} (${w.job})`).join(', ')} and others${clock?.[1] === 'false' ? '. The time of day stands still in this world: /gamerule doDaylightCycle true lets them have evenings and nights' : ''}`);
await done(n > 0 ? 0 : 1);
