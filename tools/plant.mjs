// Real trees, bushes and flowers on free ground: node tools/plant.mjs <world> <dir> --at X Z [--radius 50] [--trees cherry,oak] [--dense 1..3] --port N | --undo
// The game grows them itself (/place feature), each one different. Streets, houses and fields stay free.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { Land } from '../mindcraft/src/agent/building/land.js';
import { survey } from '../mindcraft/src/agent/building/town.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), need = createRequire(path.join(ROOT, 'mindcraft/package.json')), registry = need('prismarine-registry')('1.21.6'), Block = need('prismarine-block')(registry);
const has = k => process.argv.includes(k), arg = (k, d, n = 1) => (has(k) ? (n === 1 ? process.argv[process.argv.indexOf(k) + 1] : process.argv.slice(process.argv.indexOf(k) + 1, process.argv.indexOf(k) + 1 + n)) : d);
const [world, where] = process.argv.slice(2), dir = path.resolve(where), t0 = Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)), file = f => path.join(dir, f);
fs.mkdirSync(dir, { recursive: true });
const log = m => { const line = `[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`; console.log(line); fs.appendFileSync(file('log.txt'), line + '\n'); };
const con = c => { for (let t = 0; ; t++) try { fs.appendFileSync(path.join(ROOT, 'swarm/runs', world, 'console.txt'), c + '\n'); return; } catch (err) { if (t > 60) throw err; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } };

if (has('--undo')) {
    const { box, cells } = JSON.parse(fs.readFileSync(file('before.json'), 'utf8'));
    con(`forceload add ${box.join(' ')}`); await sleep(1500);
    const lines = cells.sort((a, b) => (a[3] === 'air' ? -1 : 1) - (b[3] === 'air' ? -1 : 1) || b[1] - a[1]).map(c => `setblock ${c[0]} ${c[1]} ${c[2]} ${c[3]}`);
    for (let i = 0; i < lines.length; i += 400) { con(lines.slice(i, i + 400).join('\n')); await sleep(250); }
    con(`forceload remove ${box.join(' ')}`);
    log(`DONE: ${cells.length} blocks of green are gone again`);
    process.exit(0);
}

const [cx, cz] = arg('--at', null, 2).map(Number), R = Math.max(10, Math.min(110, +arg('--radius', 50))), dense = Math.max(1, Math.min(3, +arg('--dense', 2))), x0 = cx - R, z0 = cz - R, size = 2 * R;
const eye = need('mineflayer').createBot({ host: '127.0.0.1', port: +arg('--port', 55951), username: `surveyor${process.pid % 10000}`, auth: 'offline', version: '1.21.6', viewDistance: 12, checkTimeoutInterval: 180000 });
eye.on('error', e => log(e.message));
await new Promise((ok, no) => { eye.once('spawn', ok); eye.once('end', no); });
eye.physicsEnabled = false;
con(`gamemode spectator ${eye.username}`);
await sleep(800);
const goTo = async (x, z) => { con(`tp ${eye.username} ${x} 150 ${z}`); for (let t = 0; t < 100 && Math.hypot(eye.entity.position.x - x, eye.entity.position.z - z) > 3; t++) await sleep(100); };
const land = await Land.read(eye, x0, z0, size, goTo), at = (x, y, z) => land.name(x, y, z), map = survey(at, x0, z0, size, (x, y, z) => land.biome(x, y, z)), I = (x, z) => (x - x0) * size + z - z0;

// what grows here, or what was asked for
const KINDS = { oak: ['oak', 'fancy_oak'], birch: ['birch', 'super_birch_bees_0002'], cherry: ['cherry'], jungle: ['jungle_tree', 'jungle_bush'], azalea: ['azalea_tree'], dark_oak: ['dark_oak'], acacia: ['acacia'], spruce: ['spruce', 'pine'], pale_oak: ['pale_oak'], mangrove: ['mangrove'], swamp: ['swamp_oak'] };
const HOME = [[/jungle|bamboo/, ['jungle', 'azalea', 'oak', 'cherry']], [/cherry/, ['cherry', 'birch', 'oak']], [/taiga|snow|grove|frozen/, ['spruce', 'birch']], [/savanna|desert|badlands/, ['acacia', 'azalea']], [/birch/, ['birch', 'cherry', 'oak']], [/./, ['oak', 'birch', 'cherry', 'azalea']]];
const biome = Object.entries(map.biomes).filter(([b]) => !/river|ocean|beach/.test(b)).sort((a, b) => b[1] - a[1])[0]?.[0] || 'plains', asked = String(arg('--trees', '')).split(',').map(t => t.trim().replace(/_?trees?$/, '')).filter(t => KINDS[t]), kinds = asked.length ? asked : HOME.find(([re]) => re.test(biome))[1];
const GREEN = /^(grass_block|dirt|podzol|moss_block|coarse_dirt|rooted_dirt)$/, SOFT = /leaves|grass$|fern|flower|bush|poppy|dandelion|tulip|daisy|bluet|allium|cornflower|orchid|lily|petals|vine|litter|azalea$|moss_carpet|_log$|sapling|snow$/;
const street = new Set(); // beds and lanes next to houses stay walkable
const free = (x, z, r, up) => { // nothing somebody built stands within r
    const g = map.h[I(x, z)];
    for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) {
        if (x + a < x0 || z + b < z0 || x + a >= x0 + size || z + b >= z0 + size) return false;
        if (Math.max(Math.abs(a), Math.abs(b)) <= 2 && (!GREEN.test(map.top[I(x + a, z + b)] || '') || Math.abs(map.h[I(x + a, z + b)] - g) > 2)) return false;
        for (let y = g + 2; y <= g + up; y++) { const n = at(x + a, y, z + b); if (n && !SOFT.test(n) && !GREEN.test(n) && n !== 'stone') return false; }
    }
    return true;
};
let seed = cx * 31 + cz; const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const gap = [9, 6.5, 5][dense - 1], trees = [], logs = [];
for (let x = x0; x < x0 + size; x++) for (let z = z0; z < z0 + size; z++) if (map.tree[I(x, z)] === 1) logs.push([x, z]);
for (let t = 0; t < size * size / 3; t++) {
    const x = x0 + 4 + Math.floor(rand() * (size - 8)), z = z0 + 4 + Math.floor(rand() * (size - 8)), q = I(x, z);
    if (Math.hypot(x - cx, z - cz) > R || !/^(grass_block|podzol|moss_block)$/.test(map.top[q] || '') || map.tree[q] || [...trees, ...logs].some(p => Math.hypot(p[0] - x, p[1] - z) < gap)) continue;
    if (free(x, z, 3, 9)) trees.push([x, z, map.h[q] + 1]);
}
const group = new Map(), kindAt = (x, z) => { const k = `${Math.floor(x / 22)},${Math.floor(z / 22)}`; if (!group.has(k)) group.set(k, kinds[Math.floor(rand() * kinds.length)]); return rand() < 0.75 ? group.get(k) : kinds[Math.floor(rand() * kinds.length)]; }; // small groves of one kind, with a few others in between
const box = [x0, z0, x0 + size - 1, z0 + size - 1];
con(`forceload add ${box.join(' ')}`);
await sleep(1200);
const lines = trees.map(([x, z, y]) => { const k = KINDS[kindAt(x, z)]; return `place feature minecraft:${k[Math.floor(rand() * k.length)]} ${x} ${y} ${z}`; });
const BEDS = ['flower_default', 'flower_flower_forest', 'flower_meadow', 'patch_grass', 'patch_grass', 'patch_tall_grass', 'forest_flowers', 'patch_large_fern', ...(kinds.includes('cherry') ? ['flower_cherry'] : [])];
for (let t = 0; t < size * size * dense / 260; t++) { const x = x0 + 2 + Math.floor(rand() * (size - 4)), z = z0 + 2 + Math.floor(rand() * (size - 4)), q = I(x, z); if (map.top[q] === 'grass_block' && Math.hypot(x - cx, z - cz) <= R) lines.push(`place feature minecraft:${BEDS[Math.floor(rand() * BEDS.length)]} ${x} ${map.h[q] + 1} ${z}`); }
for (let i = 0; i < lines.length; i += 12) { con(lines.slice(i, i + 12).join('\n')); await sleep(120); }
await sleep(2500);
const now = await Land.read(eye, x0, z0, size, goTo), cells = [], state = id => { if (!id) return 'air'; const b = Block.fromStateId(id, 0), q = Object.entries(b.getProperties()); return b.name + (q.length ? `[${q.map(e => e.join('=')).join(',')}]` : ''); };
let grown = 0, hurt = 0;
for (const [x, z, y] of trees) if (/_log$/.test(now.name(x, y, z) || '') || /_log$/.test(now.name(x, y + 1, z) || '')) grown++;
for (let x = x0; x < x0 + size; x++) for (let z = z0; z < z0 + size; z++) for (let y = 45; y < 310; y++) { const a = land.at(x, y, z), b = now.at(x, y, z); if (a === b) continue; const n = now.name(x, y, z) || '', o = land.name(x, y, z) || ''; if (SOFT.test(n) || SOFT.test(o) || GREEN.test(n)) { cells.push([x, y, z, state(a)]); if (o && !SOFT.test(o) && !GREEN.test(o)) hurt++; } }
fs.writeFileSync(file('before.json'), JSON.stringify({ box, cells }));
if (has('--look')) now.picture(file('now.json'));
con(`forceload remove ${box.join(' ')}`);
eye.quit();
log(`DONE: ${grown} trees (${kinds.join(', ')}), ${lines.length - trees.length} patches of flowers and grass, ${cells.length} blocks of green${hurt ? `, ${hurt} blocks that were not green replaced` : ''}`);
await sleep(300);
process.exit(0);
