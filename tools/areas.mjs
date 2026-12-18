// The name of a place appears when somebody walks in. It is a data pack, so it works without any bot:
// node tools/areas.mjs <world> [--off]
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), world = process.argv[2], run = path.join(ROOT, 'swarm/runs', world), pack = path.join(run, 'world/datapacks/claude_areas'), read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const con = c => { for (let t = 0; ; t++) try { fs.appendFileSync(path.join(run, 'console.txt'), c + '\n'); return; } catch (err) { if (t > 60) throw err; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } };
if (process.argv.includes('--off')) { if (fs.existsSync(pack)) { con('schedule clear claude_areas:look'); fs.rmSync(pack, { recursive: true }); con('reload'); } console.log('DONE: no more names of places'); process.exit(0); }

// --towns: where the crew of this world keeps its plans
const towns = path.resolve(process.argv[process.argv.indexOf('--towns') + 1]), places = [];
for (const d of fs.readdirSync(towns)) {
    const b = read(path.join(towns, d, 'box.json')), spec = read(path.join(towns, d, 'spec.json')), concept = read(path.join(towns, d, 'concept.json')), cave = read(path.join(towns, d, 'cave.json')), name = concept?.name || spec?.name;
    if (!b || !name || (spec && !spec.done)) continue;
    places.push({ id: d.replace(/[^a-z0-9_]/g, '_'), name: name[0].toUpperCase() + name.slice(1), x0: b.x0 - 3, x1: b.x1 + 3, z0: b.z0 - 3, z1: b.z1 + 3, y0: cave ? cave.low : 50, y1: cave ? Math.max(...cave.roof) + 4 : 320 });
}
places.sort((a, b) => (b.x1 - b.x0) * (b.z1 - b.z0) - (a.x1 - a.x0) * (a.z1 - a.z0)); // a small place inside a big one speaks last
const files = new Map(), box = p => `x=${p.x0},y=${p.y0},z=${p.z0},dx=${p.x1 - p.x0},dy=${p.y1 - p.y0},dz=${p.z1 - p.z0}`;
files.set('pack.mcmeta', JSON.stringify(read(path.join(run, 'world/datapacks/claude_magic/pack.mcmeta')) ? { pack: { ...read(path.join(run, 'world/datapacks/claude_magic/pack.mcmeta')).pack, description: 'names of places' } } : { pack: { pack_format: 80, description: 'names of places' } }));
files.set('data/minecraft/tags/function/load.json', '{"values":["claude_areas:look"]}');
files.set('data/claude_areas/function/look.mcfunction', ['schedule function claude_areas:look 10t replace', ...places.flatMap(p => [`execute as @a[tag=in_${p.id}] unless entity @s[${box({ ...p, x0: p.x0 - 5, x1: p.x1 + 5, z0: p.z0 - 5, z1: p.z1 + 5 })}] run tag @s remove in_${p.id}`, `execute as @a[${box(p)},tag=!in_${p.id}] run function claude_areas:enter/${p.id}`])].join('\n'));
for (const p of places) files.set(`data/claude_areas/function/enter/${p.id}.mcfunction`, [`tag @s add in_${p.id}`, 'title @s times 10 50 20', `title @s subtitle {"text":${JSON.stringify(p.name)},"italic":true,"color":"white"}`, 'title @s title {"text":""}'].join('\n'));
let news = false;
const old = fs.existsSync(pack) ? fs.readdirSync(pack, { recursive: true }).map(f => String(f).replace(/\\/g, '/')).filter(f => fs.statSync(path.join(pack, f)).isFile()) : [];
for (const f of old) if (!files.has(f)) { fs.rmSync(path.join(pack, f)); news = true; }
for (const [f, text] of files) { const to = path.join(pack, f); if (fs.existsSync(to) && fs.readFileSync(to, 'utf8') === text) continue; fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, text); news = true; }
if (news) { con('reload'); if (!old.length) setTimeout(() => { con('datapack enable "file/claude_areas"'); setTimeout(() => process.exit(0), 300); }, 2500); }
console.log(`DONE: ${places.length} places say their name${news ? '' : ', nothing new'}`);
