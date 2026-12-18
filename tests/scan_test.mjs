// How well does the scanner read? Every building of a finished town, scanned from a copy of the real world, against its plan.
// Usage: node tests/scan_test.mjs <town dir> <city|village> [--show id]
import fs from 'fs'; import { createRequire } from 'module';
const B = '../mindcraft/src/agent/building/', { Land } = await import(B + 'land.js'), { paletteFor } = await import(B + 'concept.js'), { planTown, survey } = await import(B + 'town.js'), { parseDesign, expand } = await import(B + 'design.js'), { decorate } = await import(B + 'details.js'), { scan, describe } = await import(B + 'scan.js');
const [dir, kind] = process.argv.slice(2), registry = createRequire(new URL('../mindcraft/package.json', import.meta.url))('prismarine-registry')('1.21.6'), old = Land.load(registry, dir + '/land'), now = Land.load(registry, dir + '/now'), box = JSON.parse(fs.readFileSync(dir + '/box.json')), size = box.x1 - box.x0;
const map = survey((x, y, z) => old.name(x, y, z), old.x0, old.z0, size, (x, y, z) => old.biome(x, y, z)), town = planTown(map, { kind, seed: 1, palette: paletteFor(map, fs.readFileSync(dir + '/wish.txt', 'utf8')) }), concept = JSON.parse(fs.readFileSync(dir + '/concept.json'));
const propsAt = (x, y, z) => { const id = now.at(x, y, z); return id ? now.Block.fromStateId(id, 0).getProperties() : {}; };
const right = { storeys: 0, size: 0, door: 0, wall: 0 }, want = { things: 0, found: 0, rooms: 0 }, wrong = [];
let n = 0;
for (const p of town.plots) {
    const f = `${dir}/drawings/${p.id}.txt`; if (!fs.existsSync(f)) continue;
    const d = parseDesign(fs.readFileSync(f, 'utf8')), house = expand(d), s = scan((x, y, z) => now.name(x, y, z), { x0: now.x0 + p.x0, x1: now.x0 + p.x1, z0: now.z0 + p.z0, z1: now.z0 + p.z1, y0: p.y }, { propsAt });
    n++;
    if (!s) { wrong.push(`${p.id} nothing found`); continue; }
    if (process.argv.includes('--show') && +process.argv.at(-1) === p.id) console.log(describe(s, { name: concept.buildings[p.id].name }), '\n');
    const flip = /west|east/.test(p.front) !== /west|east/.test('south'), dims = [house.width, house.depth].sort().join(), got = [s.size[0], s.size[2]].sort(), floors = d.plans.length;
    const close = [house.width, house.depth].sort((a, b) => a - b).every((v, i) => Math.abs(v - [s.size[0], s.size[2]].sort((a, b) => a - b)[i]) <= 3); void dims; void got; void flip;
    if (s.storeys.length === floors) right.storeys++; else wrong.push(`${p.id} storeys ${s.storeys.length} instead of ${floors}`);
    if (close) right.size++; else wrong.push(`${p.id} size ${s.size[0]}x${s.size[2]} instead of ${house.width}x${house.depth}`);
    if (s.doors.some(q => q.side === p.front)) right.door++; else wrong.push(`${p.id} door ${s.doors.map(q => q.side)} instead of ${p.front}`);
    // furniture: each kind that stands in the plan, inside the walls
    const kinds = new Map(), THINGS = /chest$|barrel$|crafting_table|furnace$|^bed$|_bed$|bookshelf$|lectern|anvil|enchanting_table|brewing_stand|cauldron|loom|jukebox|composter/;
    for (const c of house.cells.values()) if (THINGS.test(c.block)) kinds.set(/bed$/.test(c.block) ? 'bed' : c.block, (kinds.get(/bed$/.test(c.block) ? 'bed' : c.block) || 0) + 1);
    const seen = new Map(); for (const f of s.storeys) for (const [b, k] of f.things) { const q = /bed$/.test(b) ? 'bed' : b; seen.set(q, (seen.get(q) || 0) + k); }
    for (const [b] of kinds) { want.things++; if (seen.has(b)) want.found++; else if (wrong.length < 60) wrong.push(`${p.id} ${b} not seen`); }
    const walls = new Map(); for (const c of house.cells.values()) if (!/glass|bars|stairs|slab|air|planks/.test(c.block)) walls.set(c.block, (walls.get(c.block) || 0) + 1);
    const main = [...walls].sort((a, b) => b[1] - a[1]).slice(0, 3).map(e => e[0]), sees = Object.values(s.sides).flatMap(v => v.blocks.slice(0, 3).map(e => e[0]));
    if (main.some(m => sees.includes(m))) right.wall++; else wrong.push(`${p.id} walls ${sees.slice(0, 3)} instead of ${main}`);
}
console.log(`${n} buildings. storeys ${right.storeys}, size ${right.size}, door side ${right.door}, main wall ${right.wall}, kinds of furniture ${want.found}/${want.things}`);
console.log(wrong.slice(0, 40).join('\n'));
