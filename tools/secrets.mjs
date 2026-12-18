// Hides easter eggs in a town or project: rooms under the grass with a hatch, tiny scenes behind houses and on roofs, and
// riddles that lead from one to the next. The code finds places where nothing can break, Sonnet fills them.
// node tools/secrets.mjs <world> <town or project dir> --port N [--many 8] [--wish "..."] [--player name] | --undo
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { Land } from '../mindcraft/src/agent/building/land.js';
import { survey } from '../mindcraft/src/agent/building/town.js';
import { LiveClaude } from '../mindcraft/src/models/claude_live.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), need = createRequire(path.join(ROOT, 'mindcraft/package.json')), registry = need('prismarine-registry')('1.21.6'), Block = need('prismarine-block')(registry);
const has = k => process.argv.includes(k), arg = (k, d) => (has(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const [world, where] = process.argv.slice(2), town = path.resolve(where), base = path.join(town, 'secrets'), t0 = Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)), read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
fs.mkdirSync(base, { recursive: true });
const log = m => { const line = `[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`; console.log(line); fs.appendFileSync(path.join(base, 'log.txt'), line + '\n'); };
const con = c => { for (let t = 0; ; t++) try { fs.appendFileSync(path.join(ROOT, 'swarm/runs', world, 'console.txt'), c + '\n'); return; } catch (err) { if (t > 60) throw err; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } };
const send = async lines => { for (let i = 0; i < lines.length; i += 200) { con(lines.slice(i, i + 200).join('\n')); await sleep(200); } };
const runs = fs.readdirSync(base).filter(f => /^\d+\.json$/.test(f)).sort();

if (has('--undo')) {
    const last = runs.at(-1), r = last && read(path.join(base, last));
    if (!r) { log('DONE: nothing was hidden here'); process.exit(0); }
    con(`forceload add ${r.box.join(' ')}`); await sleep(2000);
    await send([`kill @e[tag=${r.tag}]`, ...[...r.before].reverse().map(([x, y, z, s]) => `setblock ${x} ${y} ${z} ${s}`)]);
    await sleep(800);
    con(`kill @e[type=item,x=${r.box[0]},y=0,z=${r.box[1]},dx=${r.box[2] - r.box[0]},dy=200,dz=${r.box[3] - r.box[1]}]\nforceload remove ${r.box.join(' ')}`);
    fs.renameSync(path.join(base, last), path.join(base, `${last}.gone`));
    log(`DONE: ${r.eggs.length} easter eggs are gone again`);
    process.exit(0);
}

// ---- the place and what stands there
const spec = read(path.join(town, 'spec.json')), place = read(path.join(town, 'place.json')), concept = read(path.join(town, 'concept.json')), box = read(path.join(town, 'box.json'));
const marks = spec?.parts && place ? spec.parts.filter(p => !p.machine && p.size[1] > 5).map(p => ({ name: p.name, what: p.what.slice(0, 140), x0: place.x + p.at[0], z0: place.z + p.at[1], x1: place.x + p.at[0] + p.size[0] - 1, z1: place.z + p.at[1] + p.size[2] - 1 })) : (read(path.join(town, 'plots.json')) || []).map(p => ({ name: concept.buildings[p.id]?.name, what: (concept.buildings[p.id]?.what || '').slice(0, 140), x0: p.x0, z0: p.z0, x1: p.x1, z1: p.z1 })).filter(m => m.name);
const name = spec?.name || concept?.name, size = Math.min(256, Math.max(box.x1 - box.x0, box.z1 - box.z0) + 1), many = Math.max(2, Math.min(14, +arg('--many', 8)));
const eye = need('mineflayer').createBot({ host: '127.0.0.1', port: +arg('--port', 55951), username: `surveyor${process.pid % 10000}`, auth: 'offline', version: '1.21.6', viewDistance: 12, checkTimeoutInterval: 180000 });
eye.on('error', e => log(e.message));
await new Promise((ok, no) => { eye.once('spawn', ok); eye.once('end', no); });
eye.physicsEnabled = false;
con(`gamemode spectator ${eye.username}`);
await sleep(800);
const goTo = async (x, z) => { con(`tp ${eye.username} ${x} 150 ${z}`); for (let t = 0; t < 100 && Math.hypot(eye.entity.position.x - x, eye.entity.position.z - z) > 3; t++) await sleep(100); };
const land = await Land.read(eye, box.x0, box.z0, size, goTo), at = (x, y, z) => land.name(x, y, z), map = survey(at, box.x0, box.z0, size, (x, y, z) => land.biome(x, y, z)), I = (x, z) => (x - box.x0) * size + z - box.z0;

// ---- places
const EARTH = /^(stone|dirt|grass_block|coarse_dirt|rooted_dirt|podzol|moss_block|mud|clay|deepslate|granite|diorite|andesite|tuff|calcite|dripstone_block|sandstone|red_sandstone|sand|gravel|.*_ore)$/, SOFT = /^(short_grass|tall_grass|fern|large_fern|dandelion|poppy|.*_tulip|oxeye_daisy|azure_bluet|cornflower|allium|blue_orchid|lily_of_the_valley|pink_petals|wildflowers|bush|leaf_litter|snow)$/;
const inside = (x, z) => x > box.x0 + 1 && z > box.z0 + 1 && x < box.x0 + size - 2 && z < box.z0 + size - 2, all = (x0, x1, y0, y1, z0, z1, ok) => { for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) { if (!inside(x, z)) return false; for (let y = y0; y <= y1; y++) if (!ok(at(x, y, z), x, y, z)) return false; } return true; };
let seed = runs.length * 7919 + 17 + box.x0; const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const taken = runs.flatMap(f => read(path.join(base, f)).eggs.map(e => e.at)), clear = (x, z, d) => !taken.some(p => Math.hypot(p[0] - x, p[2] - z) < d);
const off = (m, x, z) => Math.hypot(Math.max(m.x0 - x, x - m.x1, 0), Math.max(m.z0 - z, z - m.z1, 0)), side = (m, x, z) => [z < m.z0 ? 'north' : z > m.z1 ? 'south' : '', x < m.x0 ? 'west' : x > m.x1 ? 'east' : ''].filter(Boolean).join(' ');
const spots = { room: [], yard: [], roof: [] };
for (let t = 0; t < 60000; t++) {
    const x = box.x0 + 8 + Math.floor(rand() * (size - 16)), z = box.z0 + 8 + Math.floor(rand() * (size - 16)), i = I(x, z), g = map.h[i], near = [...marks].sort((a, b) => off(a, x, z) - off(b, x, z))[0], d = near ? off(near, x, z) : 99;
    if (map.water[i] || !inside(x, z)) continue;
    if (spots.room.length < 40 && d > 0 && d < 9 && /^(grass_block|dirt|podzol|moss_block)$/.test(at(x, g, z) || '') && (!at(x, g + 1, z) || SOFT.test(at(x, g + 1, z))) && !at(x, g + 2, z) && all(x - 1, x + 7, g - 9, g - 4, z - 1, z + 7, n => EARTH.test(n || '')) && all(x - 1, x + 1, g - 4, g - 1, z - 1, z + 1, n => EARTH.test(n || ''))) spots.room.push({ kind: 'room', x, z, y: g, near });
    if (spots.yard.length < 40 && d > 1 && d < 8 && all(x - 2, x + 2, g, g, z - 2, z + 2, n => n === 'grass_block') && all(x - 2, x + 2, g + 1, g + 5, z - 2, z + 2, (n, a, y) => !n || (y === g + 1 && SOFT.test(n)))) spots.yard.push({ kind: 'yard', x: x - 2, z: z - 2, y: g, near });
    if (spots.roof.length < 40 && near && d === 0) { // the highest solid level of the house, wide enough to stand on
        let y = 310; while (y > g && !at(x, y, z)) y--;
        if (y > g + 5 && all(x - 2, x + 2, y, y, z - 2, z + 2, n => n && !/slab|stairs|leaves|glass|fence|wall$|lantern|light|_bars|chain|rail|carpet|water|farmland|trapdoor/.test(n)) && all(x - 2, x + 2, y + 1, y + 5, z - 2, z + 2, n => !n)) spots.roof.push({ kind: 'roof', x: x - 2, z: z - 2, y, near });
    }
}
const chosen = [], used = new Set();
for (const want of Array.from({ length: many * 3 }, (_, k) => ['room', 'yard', 'roof'][k % 3])) {
    if (chosen.length >= many) break;
    const s = spots[want].filter(q => !used.has(q.near) && clear(q.x, q.z, 10) && !chosen.some(c => Math.hypot(c.x - q.x, c.z - q.z) < 18))[0];
    if (s) { chosen.push(s); used.add(s.near); }
}
log(`${name}: room for ${spots.room.length} hidden rooms, ${spots.yard.length} scenes on the grass, ${spots.roof.length} on roofs; ${chosen.length} chosen`);
if (!chosen.length) { log('DONE: no good hiding place was found'); eye.quit(); await sleep(300); process.exit(0); }

// ---- what is in them
const words = s => (s.kind === 'room' ? `a secret room under the grass, 7 wide, 4 high, 7 deep, with a hatch in the grass ${Math.round(off(s.near, s.x, s.z))} blocks ${side(s.near, s.x, s.z)} of "${s.near.name}"` : s.kind === 'yard' ? `a tiny scene on the grass, 5 x 5, ${side(s.near, s.x, s.z) || 'beside'} of "${s.near.name}"` : `a tiny scene on the roof of "${s.near.name}", 5 x 5`) + ` (${s.near.what})`;
const SYSTEM = `You hide easter eggs in a Minecraft town for a friend who will hunt for them. Each one makes them grin: a joke, a secret, a little story about the people of this town, a nod to Minecraft lore or to classics of games and films. Never generic "treasure room": every egg is one clear idea, surprising at this very place, and different from all the others.

You get a numbered list of places. Answer with one JSON object and nothing else: {"eggs":[{"n":1,"name":"...","blocks":[[x,y,z,"block"]],"signs":[{"at":[x,y,z],"lines":["","","",""],"turn":0}],"chest":{"at":[x,y,z],"facing":"south","items":[{"id":"cookie","count":3,"name":"..."}]},"mobs":[{"type":"sheep","at":[x,y,z],"name":"jeb_"}]}],"start":["","","",""]}
- Coordinates are inside the egg: x to the east, z to the south, y up from 0 = standing on the floor. A room has x 0 to 6, z 0 to 6, y 0 to 3; its ladder comes down at x 0, z 0, so keep [0,y,0], [1,y,0], [0,y,1] and [1,y,1] free. A scene has x 0 to 4, z 0 to 4, y 0 to 4.
- "blocks": 10 to 60 per egg, full block states where they matter: "oak_stairs[facing=north]", "candle[candles=3,lit=true]", "potted_red_tulip". For a room also "wall", "floor" and "light" (a full block that glows), each one block name: the code lays them. Nothing hangs in the air. No tnt, lava, fire, command blocks or redstone.
- "signs" stand on the floor, or on a block you placed. "turn" 0 to 15, 0 looks south, 8 north, 4 west, 12 east; towards whoever comes. Four lines of at most 15 characters. Funny, plain words.
- Exactly one sign in every egg but the last gives the riddle to the next egg (by number) without naming the place: describe the building or what happens there. The last egg is the finale and says so. "start" is the sign in the middle of the town with the riddle to egg 1.
- "chest" in about half of them, with one to six things that belong to the story, some with a funny name. "mobs": at most two per egg, of sheep, cat, rabbit, chicken, frog, axolotl, parrot, fox, pig, cow, allay, armadillo, snow_golem, villager, armor_stand; they stand still and can have a name.`;
const mind = new LiveClaude({ model: 'claude-sonnet-5-5', system: SYSTEM });
const ask = `The town: ${name}. ${concept?.style || spec?.style || ''}\nThe friend is called ${arg('--player', 'the player')}.${arg('--wish') ? ` What they asked for: ${arg('--wish')}` : ''}\nPlaces:\n${chosen.map((s, i) => `${i + 1}. ${words(s)}`).join('\n')}`;
let plan = null;
for (let n = 0, q = ask; n < 3 && !plan; n++) { const raw = await mind.ask(q); try { plan = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)); if (!Array.isArray(plan.eggs)) plan = null; } catch (err) { q = `That is not valid JSON (${err.message}). Send the whole object again.`; } }
mind.close();
if (!plan) { log('DONE: no usable ideas came back, nothing was hidden'); eye.quit(); await sleep(300); process.exit(1); }

// ---- putting it there
const tag = `secret_${Date.now().toString(36)}`, before = [], set = [], late = [], mobs = [], eggs = [], had = new Set();
const state = id => { if (!id) return 'air'; const b = Block.fromStateId(id, 0), q = Object.entries(b.getProperties()); return b.name + (q.length ? `[${q.map(e => e.join('=')).join(',')}]` : ''); };
const BANNED = /tnt|lava|fire$|command|redstone|portal|bedrock|barrier|structure|jigsaw|spawner|piston|observer|dispenser|dropper|hopper|sculk|repeater|comparator|^water$|lever|button|rail|pressure|tripwire|light$|debug/, fine = s => { const [, n, p] = String(s).replace('minecraft:', '').match(/^([a-z0-9_]+)(\[[a-z0-9_=,]*\])?$/) || []; return n && registry.blocksByName[n] && (!BANNED.test(n) || /^(sea_|ochre_|pearlescent_|verdant_)/.test(n) || n === 'redstone_lamp' || n === 'campfire') ? n + (p || '') : null; };
const put = (x, y, z, s, where = set, data = '') => { const k = `${x},${y},${z}`; if (!had.has(k)) { had.add(k); before.push([x, y, z, state(land.at(x, y, z))]); } where.push(`setblock ${x} ${y} ${z} ${s}${data}`); };
const text = l => JSON.stringify({ text: String(l || '').slice(0, 18) }), sign = lines => `{front_text:{messages:[${[0, 1, 2, 3].map(i => text(lines?.[i])).join(',')}]},is_waxed:1b}`, whole = (v, a, b) => Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every((c, i) => Number.isInteger(c) && c >= 0 && c <= [a, b, a][i]);
const MOBS = /^(sheep|cat|rabbit|chicken|frog|axolotl|parrot|fox|pig|cow|allay|armadillo|snow_golem|villager|armor_stand)$/, HANGS = /torch|lantern|candle|carpet|potted|flower|sign|banner|_bed|door|ladder|vine|head|skull|cake|bell|chain/;
let dropped = 0;
for (const [i, s] of chosen.entries()) {
    const e = plan.eggs.find(q => +q.n === i + 1);
    if (!e) continue;
    const room = s.kind === 'room', max = room ? [6, 3] : [4, 4], O = room ? [s.x, s.y - 8, s.z] : [s.x, s.y + 1, s.z], keep = (x, y, z) => room && x <= 1 && z <= 1;
    if (room) { // shell, air, ladder and a hatch that lies in the grass
        const wall = fine(e.wall) || 'stone_bricks', floor = fine(e.floor) || 'spruce_planks', light = fine(e.light) || 'sea_lantern';
        for (let x = -1; x <= 7; x++) for (let z = -1; z <= 7; z++) for (let y = -1; y <= 4; y++) { const edge = x < 0 || z < 0 || x > 6 || z > 6; put(O[0] + x, O[1] + y, O[2] + z, y === -1 ? floor : y === 4 ? ((x === 3 && z === 3) || (x === 5 && z === 1) || (x === 1 && z === 5) ? light : wall) : edge ? wall : 'air'); }
        for (let y = O[1]; y < s.y; y++) { if (y > O[1] + 3) put(s.x, y, s.z - 1, at(s.x, y, s.z - 1) === 'sand' || at(s.x, y, s.z - 1) === 'gravel' ? 'stone' : state(land.at(s.x, y, s.z - 1))); put(s.x, y, s.z, 'ladder[facing=south]', late); }
        put(s.x, s.y, s.z, 'spruce_trapdoor[half=top,facing=south,open=false]', late);
        if (SOFT.test(at(s.x, s.y + 1, s.z) || '')) put(s.x, s.y + 1, s.z, 'air');
    }
    for (const b of (Array.isArray(e.blocks) ? e.blocks : []).slice(0, 80)) { const f = fine(b?.[3]); if (!f || !whole(b, ...max) || keep(...b)) { dropped++; continue; } put(O[0] + b[0], O[1] + b[1], O[2] + b[2], f, HANGS.test(f) ? late : set); }
    for (const q of (Array.isArray(e.signs) ? e.signs : []).slice(0, 4)) if (whole(q?.at, ...max) && !keep(...q.at)) put(O[0] + q.at[0], O[1] + q.at[1], O[2] + q.at[2], `oak_sign[rotation=${(Math.round(+q.turn) || 0) & 15}]`, late, sign(q.lines)); else dropped++;
    if (e.chest && whole(e.chest.at, ...max) && !keep(...e.chest.at)) {
        const items = (Array.isArray(e.chest.items) ? e.chest.items : []).slice(0, 9).map((t, k) => { const id = String(t?.id || '').replace('minecraft:', ''); return registry.itemsByName[id] && !/command|spawn_egg|tnt|bedrock|barrier/.test(id) ? `{Slot:${10 + k}b,id:"minecraft:${id}",count:${Math.max(1, Math.min(registry.itemsByName[id].stackSize, Math.round(+t.count) || 1))}${t.name ? `,components:{"minecraft:custom_name":{text:${JSON.stringify(String(t.name).slice(0, 40))},italic:false}}` : ''}}` : null; }).filter(Boolean);
        put(O[0] + e.chest.at[0], O[1] + e.chest.at[1], O[2] + e.chest.at[2], `chest[facing=${/^(north|south|east|west)$/.test(e.chest.facing) ? e.chest.facing : 'south'}]`, late, `{Items:[${items.join(',')}]}`);
    }
    for (const m of (Array.isArray(e.mobs) ? e.mobs : []).slice(0, 2)) if (MOBS.test(m?.type) && whole(m.at, ...max)) mobs.push(`summon ${m.type} ${O[0] + m.at[0] + 0.5} ${O[1] + m.at[1]} ${O[2] + m.at[2] + 0.5} {Tags:["secret","${tag}"],NoAI:1b,Silent:1b,Invulnerable:1b,PersistenceRequired:1b${m.name ? `,CustomName:{text:${JSON.stringify(String(m.name).slice(0, 30))}}` : ''}}`);
    eggs.push({ n: i + 1, name: String(e.name || ''), kind: s.kind, at: [s.x, s.y + 1, s.z], near: s.near.name });
}
// the first riddle stands in the middle of the town, where people walk
const mid = [(box.x0 + box.x1) / 2, (box.z0 + box.z1) / 2];
let post = null;
for (let x = box.x0 + 4; x < box.x0 + size - 4; x++) for (let z = box.z0 + 4; z < box.z0 + size - 4; z++) { const g = map.h[I(x, z)], d = Math.hypot(x - mid[0], z - mid[1]); if ((!post || d < post.d) && !map.water[I(x, z)] && at(x, g, z) === 'grass_block' && all(x - 1, x + 1, g + 2, g + 4, z - 1, z + 1, n => !n) && (!at(x, g + 1, z) || SOFT.test(at(x, g + 1, z))) && !chosen.some(c => Math.hypot(c.x - x, c.z - z) < 8)) post = { x, z, y: g + 1, d }; }
if (post && Array.isArray(plan.start)) put(post.x, post.y, post.z, 'oak_sign[rotation=0]', late, sign(plan.start));
const area = [box.x0, box.z0, box.x0 + size - 1, box.z0 + size - 1], number = String(Date.now());
fs.writeFileSync(path.join(base, `${number}.json`), JSON.stringify({ tag, box: area, eggs, start: post && [post.x, post.y, post.z], before }));
con(`forceload add ${area.join(' ')}`);
await sleep(2000);
await send([...set, ...late, ...mobs]);
await sleep(1200);
const want = new Map([...set, ...late].map(l => { const [, x, y, z, b] = l.match(/^setblock (\S+) (\S+) (\S+) ([a-z0-9_]+)/); return [`${x},${y},${z}`, b]; }));
let good = 0, bad = {};
for (let n = 0; n < 4; n++) { // a piece of land that was not awake yet took nothing: once more for what is missing
    const now = await Land.read(eye, box.x0, box.z0, size, goTo), miss = new Set();
    good = 0; bad = {};
    for (const [k, b] of want) { const is = now.name(...k.split(',').map(Number)) || 'air'; if (is === b) good++; else { miss.add(k); bad[`${b} is ${is}`] = (bad[`${b} is ${is}`] || 0) + 1; } }
    if (!miss.size || n === 3) break;
    for (const k of miss) { const [x, , z] = k.split(',').map(Number); if (!bad[`${x >> 4},${z >> 4}`]) { bad[`${x >> 4},${z >> 4}`] = 1; await goTo(x, z); await sleep(500); } }
    bad = {};
    await send([...set, ...late].filter(l => miss.has(l.split(' ').slice(1, 4).join(','))));
    await sleep(1200);
}
con(`forceload remove ${area.join(' ')}`);
eye.quit();
log(`blocks ${good} of ${want.size} as planned${Object.keys(bad).length ? `, ${JSON.stringify(bad).slice(0, 300)}` : ''}; ${dropped} ideas left out; ${mind.cost.toFixed(2)} dollars`);
for (const e of eggs) log(`  ${e.n}. ${e.name} (${e.kind}, ${e.near}) ${e.at.join(' ')}`);
log(`DONE: ${eggs.length} easter eggs are hidden${post ? `, the first riddle is on a sign at ${post.x} ${post.y} ${post.z}` : ''}`);
await sleep(300);
process.exit(0);
