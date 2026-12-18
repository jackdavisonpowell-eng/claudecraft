// Writes the true history of the realm into books and puts them where a build keeps its books: every lectern gets one, chests and
// chiseled bookshelves get the whole set. A build without lecterns gets a few. Run again and the old books are replaced, not doubled.
// node tools/chronicle.mjs <world> <project dir> --port N [--places <towns dir>] [--home <Claude's folder>] [--dry]
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { Land } from '../mindcraft/src/agent/building/land.js';
import { gather, books } from '../mindcraft/src/agent/building/chronicle.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), MC = path.join(ROOT, 'mindcraft'), need = createRequire(path.join(MC, 'package.json'));
const has = k => process.argv.includes(k), arg = (k, d) => (has(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const [world, where] = process.argv.slice(2), dir = path.resolve(where), t0 = Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)), read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const out = path.join(dir, 'chronicle');
fs.mkdirSync(out, { recursive: true });
const log = m => { const line = `[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`; console.log(line); fs.appendFileSync(path.join(out, 'log.txt'), line + '\n'); };
const con = c => { for (let t = 0; ; t++) try { fs.appendFileSync(path.join(ROOT, 'swarm/runs', world, 'console.txt'), c + '\n'); return; } catch (err) { if (t > 60) throw err; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } };
const send = async lines => { for (let i = 0; i < lines.length; i += 40) { con(lines.slice(i, i + 40).join('\n')); await sleep(300); } };

// ---- the books
const places = path.resolve(arg('--places', path.dirname(dir))), home = path.resolve(arg('--home', path.join(MC, 'bots', 'claude_' + world)));
const set = books(gather({ places, home }), dir);
fs.writeFileSync(path.join(out, 'books.json'), JSON.stringify(set, null, 1));
log(`${set.length} books, ${set.reduce((n, b) => n + b.pages.length, 0)} pages`);
if (has('--dry')) { log('DONE: dry run, books.json written'); process.exit(0); }

const q = s => JSON.stringify(String(s)), content = b => `{title:${q(b.title.slice(0, 32))},author:${q(b.author)},pages:[${b.pages.map(q).join(',')}]}`;
const stack = b => `{id:"minecraft:written_book",count:1,components:{"minecraft:written_book_content":${content(b)},"minecraft:custom_data":{chronicle:1b,key:${q(b.key)}}}}`; // for lecterns
const item = b => `minecraft:written_book[minecraft:written_book_content=${content(b)},minecraft:custom_data={chronicle:1b,key:${q(b.key)}}]`; // for item replace

// ---- the place and what stands there
const spec = read(path.join(dir, 'spec.json')), place = read(path.join(dir, 'place.json')), box = read(path.join(dir, 'box.json'));
if (!box || !place && !spec) { log('DONE: this place has no land on file, nothing was done'); process.exit(1); }
const size = Math.min(256, Math.max(box.x1 - box.x0, box.z1 - box.z0) + 1);
const eye = need('mineflayer').createBot({ host: '127.0.0.1', port: +arg('--port', 55951), username: `surveyor${process.pid % 10000}`, auth: 'offline', version: '1.21.6', viewDistance: 12, checkTimeoutInterval: 180000 });
eye.on('error', e => log(e.message));
await new Promise((ok, no) => { eye.once('spawn', ok); eye.once('end', no); });
eye.physicsEnabled = false;
con(`gamemode spectator ${eye.username}`);
await sleep(800);
const goTo = async (x, z) => { con(`tp ${eye.username} ${x} 150 ${z}`); for (let t = 0; t < 100 && Math.hypot(eye.entity.position.x - x, eye.entity.position.z - z) > 3; t++) await sleep(100); };
const land = await Land.read(eye, box.x0, box.z0, size, goTo), at = (x, y, z) => land.name(x, y, z);
const tallest = Math.max(10, ...(spec?.parts || []).map(p => (p.size?.[1] || 0) + (p.y || 0))), y0 = Math.max(land.low, (place?.y ?? 64) - 15), y1 = Math.min(land.low + land.tall - 2, (place?.y ?? 64) + tallest + 30);
const props = (x, y, z) => land.Block.fromStateId(land.at(x, y, z), 0).getProperties();

// ---- what is there: lecterns, chests, chiseled bookshelves
const found = { lectern: [], chest: [], shelf: [] }, cache = new Map();
const kind = id => { let k = cache.get(id); if (k === undefined) { const n = land.names[id].name; k = n === 'lectern' ? 'lectern' : n === 'chest' ? 'chest' : n === 'chiseled_bookshelf' ? 'shelf' : ''; cache.set(id, k); } return k; };
for (let x = box.x0; x < box.x0 + size; x++) for (let z = box.z0; z < box.z0 + size; z++) for (let y = y0; y <= y1; y++) { const id = land.at(x, y, z), k = id && kind(id); if (k) found[k].push({ x, y, z, p: props(x, y, z) }); }
log(`found ${found.lectern.length} lecterns, ${found.chest.length} chests, ${found.shelf.length} chiseled bookshelves`);

// ---- a library without lecterns gets a few: a floor under a roof, with a wall at its back, a free head and nobody's door
const DIRS = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] }, FLOOR = /planks|stone|brick|deepslate|terracotta|quartz|polished|concrete|smooth|log$|wood$/, ROOMY = /archive|library|reading|hall|scriptorium|study|record|chronicle|chamber|bindery|school|temple/i;
const rooms = (spec?.parts || []).filter(p => ROOMY.test(p.name) && place).map(p => ({ x0: place.x + p.at[0], z0: place.z + p.at[1], x1: place.x + p.at[0] + p.size[0] - 1, z1: place.z + p.at[1] + p.size[2] - 1 }));
const spots = (many, apart, taken) => {
    const hit = [], all = [...taken];
    for (const r of rooms.length ? rooms : [{ x0: box.x0, z0: box.z0, x1: box.x0 + size - 1, z1: box.z0 + size - 1 }]) for (let x = r.x0 + 1; x < r.x1; x++) for (let z = r.z0 + 1; z < r.z1; z++) {
        if (hit.length >= many) return hit;
        for (let y = y0; y <= y1; y++) {
            const f = at(x, y, z);
            if (!f || !FLOOR.test(f) || /slab|stairs|fence|trapdoor/.test(f) || at(x, y + 1, z) || at(x, y + 2, z)) continue;
            let roof = false; for (let h = 3; h <= 16 && !roof; h++) roof = !!at(x, y + h, z) && !/glass|leaves/.test(at(x, y + h, z));
            const wall = Object.entries(DIRS).find(([, [a, b]]) => /bricks?$|planks|stone|log$|quartz|terracotta|concrete|wood$|deepslate/.test(at(x + a, y + 1, z + b) || '') && at(x + a, y + 2, z + b));
            if (!roof || !wall || all.some(s => Math.hypot(s.x - x, s.z - z) < apart && Math.abs(s.y - y) < 6)) continue;
            if (Object.values(DIRS).some(([a, b]) => /door/.test(at(x + a, y + 1, z + b) || '') || /door/.test(at(x + 2 * a, y + 1, z + 2 * b) || ''))) continue;
            const back = { north: 'south', south: 'north', west: 'east', east: 'west' }[wall[0]];
            const s = { x, y: y + 1, z, face: back }; hit.push(s); all.push(s); break;
        }
    }
    return hit;
};
const lines = [], added = [];
const cx = `${box.x0} ${box.z0} ${box.x0 + size - 1} ${box.z0 + size - 1}`;
if (found.lectern.length < 3) for (const s of spots(4 - found.lectern.length, 6, found.lectern)) { found.lectern.push({ x: s.x, y: s.y, z: s.z, p: { facing: s.face }, added: true }); added.push(`lectern ${s.x} ${s.y} ${s.z}`); }
if (!found.chest.length && !found.shelf.length) for (const s of spots(2, 3, found.lectern)) { found.chest.push({ x: s.x, y: s.y, z: s.z, p: { facing: s.face }, added: true }); added.push(`chest ${s.x} ${s.y} ${s.z}`); }
if (added.length) log(`added: ${added.join(', ')}`);
if (!found.lectern.length && !found.chest.length && !found.shelf.length) { eye.quit(); log('DONE: there is no lectern or chest here and no good spot for one, no books were placed'); process.exit(0); }

// ---- the books go in
// a lectern: the first gets the book of this place, the rest take the others in turn, so neighbours hold different books
const own = set[0], rest = set.slice(1);
let n = 0;
for (const l of found.lectern) lines.push(`setblock ${l.x} ${l.y} ${l.z} minecraft:lectern[facing=${l.p.facing || 'north'},has_book=true]${`{Book:${stack(set[n++ % set.length])},Page:0}`} replace`);
const old = `[minecraft:custom_data~{chronicle:1b}]`;
for (const c of found.chest) { // old books of ours leave, whatever else is in the chest stays; books go only into empty slots
    for (let s = 0; s < 27; s++) lines.push(`execute if items block ${c.x} ${c.y} ${c.z} container.${s} *${old} run item replace block ${c.x} ${c.y} ${c.z} container.${s} with minecraft:air`);
    if (c.added) lines.push(`setblock ${c.x} ${c.y} ${c.z} minecraft:chest[facing=${c.p.facing}] replace`);
    set.slice(0, 27).forEach((b, s) => lines.push(`execute unless items block ${c.x} ${c.y} ${c.z} container.${s} * run item replace block ${c.x} ${c.y} ${c.z} container.${s} with ${item(b)}`));
}
for (const c of found.shelf) {
    for (let s = 0; s < 6; s++) lines.push(`execute if items block ${c.x} ${c.y} ${c.z} container.${s} *${old} run item replace block ${c.x} ${c.y} ${c.z} container.${s} with minecraft:air`);
    [own, ...rest].filter(Boolean).slice(0, 6).forEach((b, s) => lines.push(`execute unless items block ${c.x} ${c.y} ${c.z} container.${s} * run item replace block ${c.x} ${c.y} ${c.z} container.${s} with ${item(b)}`));
}
// lecterns and added chests must exist before the chest commands run: the setblock lines of added chests come first
lines.sort((a, b) => (/^setblock/.test(a) ? 0 : 1) - (/^setblock/.test(b) ? 0 : 1));
fs.writeFileSync(path.join(out, 'commands.txt'), lines.join('\n') + '\n');
con(`forceload add ${cx}`); await sleep(2500);
await send(lines);
await sleep(1500);
con(`forceload remove ${cx}`);
eye.quit(); await sleep(300);
fs.writeFileSync(path.join(out, 'last.json'), JSON.stringify({ at: Date.now(), books: set.map(b => b.title), lecterns: found.lectern.map(l => [l.x, l.y, l.z]), chests: found.chest.map(l => [l.x, l.y, l.z]), shelves: found.shelf.map(l => [l.x, l.y, l.z]), added }));
log(`DONE: ${set.length} books written: ${found.lectern.length} lecterns, ${found.chest.length} chests, ${found.shelf.length} chiseled bookshelves${added.length ? `, ${added.length} of them new` : ''}`);
process.exit(0);
