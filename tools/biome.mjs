// Turns the land around a place into another biome, strongest in the middle and fading out in ragged patches:
// node tools/biome.mjs <world> <dir for its notes> --theme lava --at X Z [--around <project dir>] [--radius 60] --port N | --undo
// Only natural ground, plants and trees change. Houses, roads and other places stay as they are.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { Land } from '../mindcraft/src/agent/building/land.js';
import { survey } from '../mindcraft/src/agent/building/town.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), need = createRequire(path.join(ROOT, 'mindcraft/package.json')), registry = need('prismarine-registry')('1.21.6'), Block = need('prismarine-block')(registry);
const has = k => process.argv.includes(k), arg = (k, d, n = 1) => (has(k) ? (n === 1 ? process.argv[process.argv.indexOf(k) + 1] : process.argv.slice(process.argv.indexOf(k) + 1, process.argv.indexOf(k) + 1 + n)) : d), read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const [world, where] = process.argv.slice(2), dir = path.resolve(where), t0 = Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)), file = f => path.join(dir, f);
fs.mkdirSync(dir, { recursive: true });
const log = m => { const line = `[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`; console.log(line); fs.appendFileSync(file('log.txt'), line + '\n'); };
const con = c => { for (let t = 0; ; t++) try { fs.appendFileSync(path.join(ROOT, 'swarm/runs', world, 'console.txt'), c + '\n'); return; } catch (err) { if (t > 60) throw err; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } };
const send = async lines => { for (let i = 0; i < lines.length; i += 500) { con(lines.slice(i, i + 500).join('\n')); await sleep(220); } };
const hold = async (b, on) => { for (let x = b[0]; x <= b[2]; x += 128) for (let z = b[1]; z <= b[3]; z += 128) con(`forceload ${on ? 'add' : 'remove'} ${x} ${z} ${Math.min(b[2], x + 127)} ${Math.min(b[3], z + 127)}`); await sleep(on ? 2500 : 100); };
const runs = cells => { // neighbours of one kind in one command
    const by = new Map(), out = [];
    for (const [x, y, z, s] of cells) { const k = `${x},${y},${s}`; if (!by.has(k)) by.set(k, []); by.get(k).push(z); }
    for (const [k, zs] of by) { const [x, y, ...s] = k.split(','), b = s.join(','); zs.sort((a, c) => a - c); for (let i = 0; i < zs.length;) { let j = i; while (zs[j + 1] === zs[j] + 1) j++; out.push(j > i ? `fill ${x} ${y} ${zs[i]} ${x} ${y} ${zs[j]} ${b}` : `setblock ${x} ${y} ${zs[i]} ${b}`); i = j + 1; } }
    return out;
};
const tint = list => { const out = []; for (const [x, z, y0, y1, b] of list) out.push(`fillbiome ${x} ${y0} ${z} ${x + 3} ${y1} ${z + 3} ${b}`); return out; };
const LOOSE = /torch|lantern|candle|grass$|fern|flower|bush|tulip|daisy|bluet|poppy|dandelion|allium|orchid|cornflower|petals|litter|vine|carpet|sapling|snow$|roots|fungus|mushroom$|cactus|campfire|fire$|lava|water|azalea$|lily|sugar_cane|bud|cluster/;

if (has('--undo')) {
    const old = read(file('before.json'));
    if (!old) { log('DONE: nothing to take back'); process.exit(0); }
    await hold(old.box, true);
    const order = s => (s === 'air' ? 0 : LOOSE.test(s) ? 2 : 1);
    const cells = old.cells.map(c => [c[0], c[1], c[2], old.names[c[3]]]);
    await send(runs(cells.filter(c => /^lava|^water/.test(old.names[0]) && false)));
    for (const k of [1, 0, 2]) await send(runs(cells.filter(c => order(c[3]) === k)));
    await send(tint(old.biomes));
    await sleep(800);
    con(`kill @e[type=item,x=${old.box[0]},y=0,z=${old.box[1]},dx=${old.box[2] - old.box[0]},dy=250,dz=${old.box[3] - old.box[1]}]`);
    await hold(old.box, false);
    log(`DONE: the land is as it was, ${cells.length} blocks put back`);
    process.exit(0);
}

// ---- looks. core = around the middle, mid = where it starts to give way, edge = single patches in the old land
const W = (...q) => q.flatMap(([n, b]) => Array(n).fill(b)), THEMES = {
    lava: { biome: 'basalt_deltas', core: W([5, 'blackstone'], [4, 'basalt'], [3, 'smooth_basalt'], [3, 'tuff'], [2, 'magma_block'], [1, 'deepslate'], [1, 'gravel']), mid: W([3, 'tuff'], [3, 'coarse_dirt'], [2, 'gravel'], [2, 'blackstone'], [2, 'smooth_basalt'], [1, 'basalt']), edge: W([4, 'coarse_dirt'], [2, 'gravel'], [2, 'rooted_dirt'], [1, 'tuff']), under: 'blackstone', pool: 'lava', rim: W([3, 'magma_block'], [4, 'blackstone'], [2, 'basalt']), spike: W([4, 'basalt'], [2, 'polished_basalt'], [2, 'blackstone']), tree: 'burn', plants: ['dead_bush'], smoke: true },
    nether: { biome: 'nether_wastes', core: W([8, 'netherrack'], [2, 'crimson_nylium'], [1, 'magma_block'], [1, 'soul_soil'], [1, 'nether_quartz_ore']), mid: W([4, 'netherrack'], [3, 'coarse_dirt'], [1, 'soul_soil']), edge: W([3, 'coarse_dirt'], [1, 'netherrack']), under: 'netherrack', pool: 'lava', rim: W([2, 'magma_block'], [3, 'netherrack']), spike: W([3, 'netherrack'], [1, 'blackstone']), tree: 'burn', plants: ['crimson_roots', 'crimson_fungus'] },
    snow: { biome: 'snowy_plains', core: W([8, 'snow_block'], [1, 'packed_ice'], [1, 'stone']), mid: W([6, 'snow_block'], [2, 'grass_block[snowy=true]'], [1, 'gravel']), edge: W([3, 'snow_block'], [2, 'coarse_dirt']), under: 'dirt', pool: 'ice', rim: W([3, 'packed_ice'], [4, 'snow_block']), spike: W([3, 'packed_ice'], [2, 'blue_ice']), tree: 'frost', feature: ['spruce', 'pine'], plants: ['snow[layers=2]', 'snow[layers=1]'] },
    desert: { biome: 'desert', core: W([9, 'sand'], [1, 'sandstone']), mid: W([5, 'sand'], [2, 'coarse_dirt']), edge: W([3, 'sand'], [2, 'coarse_dirt']), under: 'sandstone', pool: 'water', rim: W([3, 'sand'], [2, 'grass_block']), spike: W([3, 'sandstone'], [1, 'smooth_sandstone'], [1, 'orange_terracotta']), tree: 'gone', plants: ['dead_bush', 'cactus', 'dead_bush'] },
    swamp: { biome: 'swamp', core: W([5, 'mud'], [4, 'grass_block'], [2, 'muddy_mangrove_roots'], [1, 'moss_block']), mid: W([2, 'mud'], [5, 'grass_block'], [1, 'podzol']), edge: W([1, 'mud'], [5, 'grass_block']), under: 'mud', pool: 'water', rim: W([3, 'mud'], [2, 'grass_block']), tree: 'keep', feature: ['swamp_oak', 'mangrove'], plants: ['fern', 'brown_mushroom', 'short_grass', 'blue_orchid'] },
    mushroom: { biome: 'mushroom_fields', core: W([9, 'mycelium'], [1, 'podzol']), mid: W([5, 'mycelium'], [2, 'podzol'], [2, 'grass_block']), edge: W([2, 'mycelium'], [2, 'podzol']), under: 'dirt', pool: 'water', rim: W([1, 'mycelium']), tree: 'gone', feature: ['huge_red_mushroom', 'huge_brown_mushroom'], plants: ['red_mushroom', 'brown_mushroom'] },
    cherry: { biome: 'cherry_grove', core: W([9, 'grass_block'], [1, 'moss_block']), mid: W([1, 'grass_block']), edge: W([1, 'grass_block']), under: 'dirt', pool: 'water', rim: W([2, 'grass_block'], [1, 'moss_block']), tree: 'gone', feature: ['cherry'], plants: ['pink_petals[flower_amount=4]', 'pink_petals[flower_amount=3]', 'pink_tulip', 'short_grass'] },
    jungle: { biome: 'jungle', core: W([6, 'grass_block'], [2, 'moss_block'], [2, 'podzol']), mid: W([6, 'grass_block'], [1, 'podzol']), edge: W([6, 'grass_block'], [1, 'moss_block']), under: 'dirt', pool: 'water', rim: W([2, 'moss_block'], [2, 'grass_block']), tree: 'keep', feature: ['jungle_tree', 'jungle_bush', 'jungle_tree', 'mega_jungle_tree'], plants: ['fern', 'short_grass', 'melon', 'fern'] },
    pale: { biome: 'pale_garden', core: W([5, 'pale_moss_block'], [4, 'grass_block']), mid: W([2, 'pale_moss_block'], [5, 'grass_block']), edge: W([1, 'pale_moss_block'], [4, 'grass_block']), under: 'dirt', pool: null, tree: 'gone', feature: ['pale_oak'], plants: ['pale_moss_carpet', 'closed_eyeblossom', 'short_grass'] },
    crystal: { biome: 'cherry_grove', core: W([5, 'calcite'], [4, 'amethyst_block'], [2, 'smooth_basalt'], [2, 'purple_concrete_powder']), mid: W([3, 'calcite'], [2, 'diorite'], [3, 'grass_block'], [1, 'amethyst_block']), edge: W([1, 'calcite'], [4, 'grass_block']), under: 'smooth_basalt', pool: 'water', rim: W([2, 'calcite'], [1, 'amethyst_block']), spike: W([4, 'amethyst_block'], [1, 'purple_stained_glass']), tree: 'gone', plants: ['amethyst_cluster', 'large_amethyst_bud', 'allium'] },
};
const theme = THEMES[String(arg('--theme', 'lava'))];
if (!theme) { log(`DONE: there is no theme ${arg('--theme')}, only ${Object.keys(THEMES).join(', ')}`); process.exit(1); }

// ---- what is there
const near = arg('--around') && path.resolve(arg('--around')), spec = near && read(path.join(near, 'spec.json')), place = near && read(path.join(near, 'place.json')), nbox = near && read(path.join(near, 'box.json'));
const R = Math.max(16, Math.min(90, +arg('--radius', 60))), mid = nbox ? [(nbox.x0 + nbox.x1) >> 1, (nbox.z0 + nbox.z1) >> 1] : arg('--at', null, 2).map(Number), seedR = nbox ? Math.max(nbox.x1 - nbox.x0, nbox.z1 - nbox.z0) / 2 * 0.72 : 4, size = Math.min(320, Math.ceil(2 * (seedR + R + 14) / 16) * 16), x0 = mid[0] - (size >> 1), z0 = mid[1] - (size >> 1);
const eye = need('mineflayer').createBot({ host: '127.0.0.1', port: +arg('--port', 55951), username: `surveyor${process.pid % 10000}`, auth: 'offline', version: '1.21.6', viewDistance: 12, checkTimeoutInterval: 180000 });
eye.on('error', e => log(e.message));
await new Promise((ok, no) => { eye.once('spawn', ok); eye.once('end', no); });
eye.physicsEnabled = false;
con(`gamemode spectator ${eye.username}`);
await sleep(800);
const goTo = async (x, z) => { con(`tp ${eye.username} ${x} 150 ${z}`); for (let t = 0; t < 100 && Math.hypot(eye.entity.position.x - x, eye.entity.position.z - z) > 3; t++) await sleep(100); };
const land = await Land.read(eye, x0, z0, size, goTo), at = (x, y, z) => land.name(x, y, z), map = survey(at, x0, z0, size, (x, y, z) => land.biome(x, y, z)), I = (x, z) => (x - x0) * size + z - z0, inside = (x, z) => x >= x0 + 2 && z >= z0 + 2 && x < x0 + size - 2 && z < z0 + size - 2;
let seed = Math.abs(mid[0] * 31 + mid[1]) + 1; const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }, pick = l => l[Math.floor(rand() * l.length)];
const nodes = new Map(), noise = (x, z, step, k) => { const a = Math.floor(x / step), b = Math.floor(z / step), e = t => t * t * (3 - 2 * t), u = e(x / step - a), v = e(z / step - b), n = (i, j) => { const q = `${k}:${i}:${j}`; if (!nodes.has(q)) { let h = 2166136261; for (const c of q + mid) h = Math.imul(h ^ c.charCodeAt(0), 16777619); h ^= h >>> 13; h = Math.imul(h, 1274126177); nodes.set(q, ((h ^ (h >>> 16)) >>> 0) / 4294967295); } return nodes.get(q); }; return (n(a, b) * (1 - u) + n(a + 1, b) * u) * (1 - v) + (n(a, b + 1) * (1 - u) + n(a + 1, b + 1) * u) * v; };
// how strong the new land is here: 1 at the place itself, 0 far away, with bays and islands
const power = (x, z) => { const d = Math.max(0, Math.hypot(x - mid[0], z - mid[1]) - seedR); return 1 - d / R + (noise(x, z, 26, 'a') - 0.5) * 0.75 + (noise(x, z, 9, 'b') - 0.5) * 0.35 + (noise(x, z, 3.5, 'c') - 0.5) * 0.15; };
const others = (arg('--taken') ? read(arg('--taken')) || [] : []).filter(b => !nbox || !(b.x0 === nbox.x0 && b.z0 === nbox.z0)), theirs = (x, z) => others.some(b => x >= b.x0 - 1 && x <= b.x1 + 1 && z >= b.z0 - 1 && z <= b.z1 + 1);
const GREEN = /^(grass_block|dirt|coarse_dirt|rooted_dirt|podzol|moss_block|pale_moss_block|mud|mycelium|sand|red_sand|gravel|stone|andesite|diorite|granite|tuff|clay|snow_block|sandstone|deepslate|calcite|.*_ore|dirt_path|farmland)$/, PLANT = /^(short_grass|tall_grass|fern|large_fern|bush|firefly_bush|leaf_litter|dead_bush|sweet_berry_bush|azalea|flowering_azalea|moss_carpet|pale_moss_carpet|pink_petals|wildflowers|melon|pumpkin|snow|dandelion|poppy|blue_orchid|allium|azure_bluet|.*_tulip|oxeye_daisy|cornflower|lily_of_the_valley|sunflower|lilac|rose_bush|peony|.*_mushroom|sugar_cane|cactus|.*_sapling|vine|bamboo)$/, LOG = /_log$|_wood$|mushroom_stem/, LEAF = /_leaves$|mushroom_block$|bee_nest|^cocoa$|^vine$/;
// the flat ground that belongs to the place itself may change too, its building not
const tall = spec?.parts?.filter(p => p.size[1] > 8 && !p.machine).map(p => ({ x0: place.x + p.at[0], z0: place.z + p.at[1], x1: place.x + p.at[0] + p.size[0] - 1, z1: place.z + p.at[1] + p.size[2] - 1 })) || [];
const own = (x, z) => nbox && x >= nbox.x0 - 2 && x <= nbox.x1 + 2 && z >= nbox.z0 - 2 && z <= nbox.z1 + 2, house = (x, y, z) => { const n = at(x, y, z); return n && !PLANT.test(n) && !LOG.test(n) && !LEAF.test(n) && !GREEN.test(n); };

const was = new Map(), put = new Map(), K = (x, y, z) => `${x},${y},${z}`, set = (x, y, z, s) => { put.set(K(x, y, z), s); }, look = (x, y, z) => put.get(K(x, y, z)) || at(x, y, z) || 'air';
const P = new Float32Array(size * size).fill(-1), ok = (x, z) => inside(x, z) && P[I(x, z)] >= 0;
for (let x = x0 + 2; x < x0 + size - 2; x++) for (let z = z0 + 2; z < z0 + size - 2; z++) {
    const i = I(x, z), g = map.h[i];
    if (map.water[i] || !GREEN.test(map.top[i] || '') || theirs(x, z)) continue;
    let built = false;
    for (let y = g + 1; y <= g + 14 && !built; y++) built = house(x, y, z);
    if (built) continue;
    P[i] = Math.max(0, power(x, z));
}
// ---- trees go first: burnt stumps, or away
let stumps = 0, leaves = 0;
if (theme.tree !== 'keep') for (let x = x0 + 2; x < x0 + size - 2; x++) for (let z = z0 + 2; z < z0 + size - 2; z++) {
    if (theirs(x, z)) continue;
    const s = power(x, z), g = map.h[I(x, z)];
    if (s < 0.28 || map.water[I(x, z)] && s < 0.4) continue;
    let top = 0;
    for (let y = g + 1; y < g + 34; y++) { const n = at(x, y, z); if (n && LOG.test(n)) top = y; }
    const trunk = LOG.test(at(x, g + 1, z) || ''), keep = trunk && rand() < 0.75 ? g + 2 + Math.floor(rand() * Math.max(1, (top - g) * 0.8)) : g;
    for (let y = g + 1; y < g + 34; y++) {
        const n = at(x, y, z);
        if (!n) continue;
        if (LEAF.test(n)) { if (theme.tree === 'frost' && s < 0.7) continue; set(x, y, z, 'air'); leaves++; } else if (LOG.test(n)) { if (theme.tree === 'frost') continue; if (theme.tree === 'burn' && y <= keep) { set(x, y, z, pick(['polished_basalt', 'basalt', 'dark_oak_wood', 'coal_block'])); stumps += y === g + 1 ? 1 : 0; } else set(x, y, z, 'air'); }
    }
}
// ---- pools: low, held by their own rim, never beside a house
const pools = new Set();
if (theme.pool) for (let t = 0, made = 0; t < 1500 && made < size / 14; t++) {
    const x = x0 + 6 + Math.floor(rand() * (size - 12)), z = z0 + 6 + Math.floor(rand() * (size - 12)), s = ok(x, z) ? P[I(x, z)] : 0, r = 1.6 + rand() * 3.4;
    if (s < 0.62) continue;
    const cells = [], g = map.h[I(x, z)];
    let fine = true;
    for (let a = -7; a <= 7 && fine; a++) for (let b = -7; b <= 7 && fine; b++) {
        const d = Math.hypot(a, b) - r - (noise(x + a, z + b, 3, 'p') - 0.5) * 2.6;
        if (d > 2) continue;
        if (!ok(x + a, z + b) || pools.has(K(x + a, 0, z + b))) { fine = false; break; }
        if (d <= 0) cells.push([x + a, z + b]);
    }
    if (!fine || cells.length < 5) continue;
    const low = Math.min(...cells.flatMap(([a, b]) => [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].map(([p, q]) => map.h[I(a + p, b + q)]))), high = Math.max(...cells.map(([a, b]) => map.h[I(a, b)]));
    if (high - low > 2) continue;
    made++;
    for (const [a, b] of cells) { pools.add(K(a, 0, b)); for (let y = low + 1; y <= map.h[I(a, b)] + 2; y++) set(a, y, b, 'air'); set(a, low, b, theme.pool); set(a, low - 1, b, theme.under); }
    for (const [a, b] of cells) for (const [p, q] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) if (!cells.some(c => c[0] === a + p && c[1] === b + q) && rand() < 0.85) { const y = map.h[I(a + p, b + q)]; set(a + p, y, b + q, pick(theme.rim)); pools.add(K(a + p, 0, b + q)); }
}
// ---- the ground itself
let painted = 0; const plants = [];
for (let x = x0 + 2; x < x0 + size - 2; x++) for (let z = z0 + 2; z < z0 + size - 2; z++) {
    if (!ok(x, z)) continue;
    const s = P[I(x, z)], y = map.h[I(x, z)], chance = Math.min(1, Math.max(0, (s - 0.06) / 0.5)), patch = noise(x, z, 5, 'd') * 0.6 + rand() * 0.4;
    if (s <= 0.06 || patch > chance) continue;
    const above = at(x, y + 1, z);
    if (above && PLANT.test(above) && (theme.tree !== 'keep' || s > 0.6)) { set(x, y + 1, z, 'air'); if (PLANT.test(at(x, y + 2, z) || '')) set(x, y + 2, z, 'air'); }
    if (pools.has(K(x, 0, z))) continue;
    const list = s > 0.62 + (rand() - 0.5) * 0.3 ? theme.core : s > 0.3 + (rand() - 0.5) * 0.25 ? theme.mid : theme.edge, vein = noise(x, z, 4, 'v'), b = list[Math.floor((vein * 0.7 + rand() * 0.3) * list.length * 0.999)];
    set(x, y, z, /sand$|gravel|powder/.test(b) && !at(x, y - 1, z) ? theme.under : b);
    painted++;
    if (s > 0.5) for (let k = 1; k <= 3; k++) if (at(x, y - k, z) && GREEN.test(at(x, y - k, z))) set(x, y - k, z, theme.under);
    if (theme.plants && rand() < (s > 0.6 ? 0.035 : 0.06) * (theme.tree === 'burn' ? 0.6 : 2.2) && look(x, y + 1, z) === 'air') plants.push([x, y + 1, z, pick(theme.plants)]);
}
// ---- pillars and boulders
let spikes = 0;
if (theme.spike) for (let t = 0; t < 900 && spikes < size / 5; t++) {
    const x = x0 + 8 + Math.floor(rand() * (size - 16)), z = z0 + 8 + Math.floor(rand() * (size - 16)), s = ok(x, z) ? P[I(x, z)] : 0;
    if (s < 0.45 || rand() > s || pools.has(K(x, 0, z))) continue;
    const r = 0.8 + rand() * 1.9, tallest = 2 + rand() * (s > 0.8 ? 8 : 4);
    spikes++;
    for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) { const d = Math.hypot(a, b), top = Math.round(tallest * (1 - d / (r + 0.6)) + (rand() - 0.5) * 1.6); if (d > r || top < 1 || !ok(x + a, z + b) || pools.has(K(x + a, 0, z + b))) continue; const g = map.h[I(x + a, z + b)]; for (let y = g + 1; y <= g + top; y++) if (look(x + a, y, z + b) === 'air' || PLANT.test(look(x + a, y, z + b))) set(x + a, y, z + b, pick(theme.spike)); }
}
if (theme.smoke) for (let t = 0, n = 0; t < 400 && n < 14; t++) { const x = x0 + 8 + Math.floor(rand() * (size - 16)), z = z0 + 8 + Math.floor(rand() * (size - 16)); if (!ok(x, z) || P[I(x, z)] < 0.6 || pools.has(K(x, 0, z)) || look(x, map.h[I(x, z)] + 1, z) !== 'air') continue; set(x, map.h[I(x, z)], z, 'campfire[lit=true,signal_fire=true]'); n++; }
for (const [x, y, z, b] of plants) { const under = look(x, y - 1, z); if (look(x, y, z) !== 'air') continue; if (b === 'dead_bush' && !/dirt|sand|terracotta|mud|podzol|moss/.test(under)) continue; if (/^(short_grass|fern|.*tulip|allium|blue_orchid|pink_petals|closed_eye|crimson)/.test(b) && !/grass_block|dirt|podzol|moss|mud|mycelium|nylium|soul/.test(under)) continue; if (b === 'cactus' && (under !== 'sand' || [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([p, q]) => look(x + p, y, z + q) !== 'air'))) continue; if (/^(campfire|magma|lava|water|ice)/.test(under)) continue; set(x, y, z, b); }

// ---- the air of the biome: ash, haze, the color of grass and water. Squares of four, so the border is ragged as well
const biomes = [], old = [];
for (let x = Math.ceil(x0 / 4) * 4; x < x0 + size - 4; x += 4) for (let z = Math.ceil(z0 / 4) * 4; z < z0 + size - 4; z += 4) if (power(x + 2, z + 2) > 0.5 && !theirs(x + 2, z + 2)) { const y = map.h[I(x + 2, z + 2)], y0 = Math.floor((y - 12) / 4) * 4, y1 = y0 + 95; biomes.push([x, z, y0, y1, theme.biome]); old.push([x, z, y0, y1, land.biome(x + 2, y, z + 2)]); }

const state = id => { if (!id) return 'air'; const b = Block.fromStateId(id, 0), q = Object.entries(b.getProperties()); return b.name + (q.length ? `[${q.map(e => e.join('=')).join(',')}]` : ''); };
const names = [], code = new Map(), cells = [], work = [[], [], []];
for (const [k, s] of put) {
    const [x, y, z] = k.split(',').map(Number), b = state(land.at(x, y, z));
    if (b === s) continue;
    if (!code.has(b)) { code.set(b, names.length); names.push(b); }
    cells.push([x, y, z, code.get(b)]);
    work[s === 'air' ? 0 : LOOSE.test(s) ? 2 : 1].push([x, y, z, s]);
}
const box = [x0, z0, x0 + size - 1, z0 + size - 1];
if (has('--look')) { const set_ = [...put].map(([k, s]) => { const [x, y, z] = k.split(',').map(Number); return { pos: { x, y, z }, block: s.replace(/\[.*/, '') }; }); log(`picture ${land.picture(file('plan.json'), set_)}`); }
if (has('--dry')) { log(`DONE: plan only, ${painted} columns, ${cells.length} blocks, ${spikes} pillars, ${stumps} stumps`); eye.quit(); await sleep(300); process.exit(0); }
if (!fs.existsSync(file('before.json'))) fs.writeFileSync(file('before.json'), JSON.stringify({ box, names, cells, biomes: old }));
await hold(box, true);
for (const w of work) await send(runs(w));
await send(tint(biomes));
await sleep(1500);
con(`kill @e[type=item,x=${x0},y=0,z=${z0},dx=${size},dy=250,dz=${size}]`);
let grown = 0;
if (theme.feature) { // trees of the new biome, the game grows them itself
    const spots = [];
    for (let t = 0; t < size * size / 4; t++) { const x = x0 + 5 + Math.floor(rand() * (size - 10)), z = z0 + 5 + Math.floor(rand() * (size - 10)); if (!ok(x, z) || rand() > P[I(x, z)] * 1.2 - 0.15 || pools.has(K(x, 0, z)) || look(x, map.h[I(x, z)] + 2, z) !== 'air' || spots.some(p => Math.hypot(p[0] - x, p[1] - z) < 6.5) || [-3, 0, 3].some(a => [-3, 0, 3].some(b => !ok(x + a, z + b)))) continue; spots.push([x, z]); }
    await send(spots.map(([x, z]) => `setblock ${x} ${map.h[I(x, z)]} ${z} ${/mushroom/.test(theme.feature[0]) ? 'mycelium' : 'grass_block'}\nsetblock ${x} ${map.h[I(x, z)] + 1} ${z} air\nplace feature minecraft:${pick(theme.feature)} ${x} ${map.h[I(x, z)] + 1} ${z}`));
    grown = spots.length;
    await sleep(2500);
}
// what really changed, trees and all, so that it can be taken back; and whatever flows where it should not
const now = await Land.read(eye, x0, z0, size, goTo), all = [], n2 = [], c2 = new Map(); let spilled = 0, good = 0;
for (let x = x0; x < x0 + size; x++) for (let z = z0; z < z0 + size; z++) for (let y = 45; y < 310; y++) { const a = land.at(x, y, z), b = now.at(x, y, z); if (a === b) continue; const s = state(a); if (!c2.has(s)) { c2.set(s, n2.length); n2.push(s); } all.push([x, y, z, c2.get(s)]); if (now.name(x, y, z) === 'lava' && !/^lava/.test(put.get(K(x, y, z)) || '')) spilled++; }
for (const [k, s] of put) if ((now.name(...k.split(',').map(Number)) || 'air') === s.replace(/\[.*/, '')) good++;
const first = read(file('before.json')), seen = new Set(first.cells.map(c => K(c[0], c[1], c[2])));
for (const c of all) if (!seen.has(K(c[0], c[1], c[2]))) { let n = first.names.indexOf(n2[c[3]]); if (n < 0) n = first.names.push(n2[c[3]]) - 1; first.cells.push([c[0], c[1], c[2], n]); }
fs.writeFileSync(file('before.json'), JSON.stringify(first));
await hold(box, false);
eye.quit();
log(`DONE: ${painted} columns of land are ${arg('--theme', 'lava')} now, ${good} of ${put.size} blocks as planned, ${stumps} burnt stumps, ${spikes} pillars, ${grown} new trees${spilled ? `, lava ran over ${spilled} blocks` : ''}`);
await sleep(300);
process.exit(0);
