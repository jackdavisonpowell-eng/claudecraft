// Takes a planned town or district away and gives the land back as it was, or puts it up again: node tools/swap.mjs <world> <town dir> --port N [--back]
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
import { Land } from '../mindcraft/src/agent/building/land.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), need = createRequire(path.join(ROOT, 'mindcraft/package.json')), registry = need('prismarine-registry')('1.21.6'), Block = need('prismarine-block')(registry);
const [world, where] = process.argv.slice(2), dir = path.resolve(where), port = +process.argv[process.argv.indexOf('--port') + 1], back = process.argv.includes('--back'), sleep = ms => new Promise(r => setTimeout(r, ms));
const con = c => { for (let t = 0; ; t++) try { fs.appendFileSync(path.join(ROOT, 'swarm/runs', world, 'console.txt'), c + '\n'); return; } catch (err) { if (t > 60) throw err; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } };
const was = Land.load(registry, path.join(dir, 'land')), { x0, z0, size } = was;
const eye = need('mineflayer').createBot({ host: '127.0.0.1', port, username: `surveyor${process.pid % 10000}`, auth: 'offline', version: '1.21.6', viewDistance: 12, checkTimeoutInterval: 180000 });
await new Promise((ok, no) => { eye.once('spawn', ok); eye.once('end', no); });
eye.physicsEnabled = false;
con(`gamemode spectator ${eye.username}`);
await sleep(800);
const goTo = async (x, z) => { con(`tp ${eye.username} ${x} 150 ${z}`); for (let t = 0; t < 100 && Math.hypot(eye.entity.position.x - x, eye.entity.position.z - z) > 3; t++) await sleep(100); };
const now = await Land.read(eye, x0, z0, size, goTo);
if (!back && !fs.existsSync(path.join(dir, 'stood.bin'))) now.save(path.join(dir, 'stood'));
const goal = back ? Land.load(registry, path.join(dir, 'stood')) : was;
const text = new Map(), state = id => { if (!text.has(id)) { const b = id ? Block.fromStateId(id, 0) : null, q = b ? Object.entries(b.getProperties()) : []; text.set(id, !b || /(^|_)air$/.test(b.name) ? 'air' : b.name + (q.length ? `[${q.map(e => e.join('=')).join(',')}]` : '')); } return text.get(id); };
const HANGS = /torch|sign|lantern|_door|_bed|button|lever|ladder|vine|rail|carpet|grass$|fern|flower|tulip|poppy|dandelion|bush|sapling|banner|pressure|candle|petals|wheat|carrots|potatoes|beetroots|sugar_cane|bamboo|kelp|seagrass|lily|snow$|water|lava/;
const work = [[], [], []]; // digging away, what stands by itself, what hangs on others
for (let x = x0; x < x0 + size; x++) for (let y = 39 + Math.min(goal.tall, now.tall); y >= 40; y--) for (let z = z0; z < z0 + size; z++) {
    const s = state(goal.at(x, y, z));
    if (s === state(now.at(x, y, z))) continue;
    let e = z;
    while (e + 1 < z0 + size && state(goal.at(x, y, e + 1)) === s && state(now.at(x, y, e + 1)) !== s) e++;
    work[s === 'air' ? 0 : HANGS.test(s) ? 2 : 1].push([y, e > z ? `fill ${x} ${y} ${z} ${x} ${y} ${e} ${s}` : `setblock ${x} ${y} ${z} ${s}`]);
    z = e;
}
con(`forceload add ${x0} ${z0} ${x0 + size - 1} ${z0 + size - 1}`);
await sleep(2500);
con(`kill @e[type=item,x=${x0},y=0,z=${z0},dx=${size},dy=250,dz=${size}]`);
for (const [i, w] of work.entries()) { w.sort((a, b) => (i ? a[0] - b[0] : b[0] - a[0])); for (let k = 0; k < w.length; k += 500) { con(w.slice(k, k + 500).map(q => q[1]).join('\n')); await sleep(220); } }
await sleep(2500);
con(`kill @e[type=item,x=${x0},y=0,z=${z0},dx=${size},dy=250,dz=${size}]`);
const then = await Land.read(eye, x0, z0, size, goTo);
let off = 0;
for (let x = x0; x < x0 + size; x++) for (let z = z0; z < z0 + size; z++) for (let y = 40; y < 40 + Math.min(goal.tall, then.tall); y++) if (then.at(x, y, z) !== goal.at(x, y, z)) off++;
con(`forceload remove ${x0} ${z0} ${x0 + size - 1} ${z0 + size - 1}`);
eye.quit();
console.log(`DONE: ${work.reduce((s, w) => s + w.length, 0)} commands, ${off} blocks differ from how it ${back ? 'stood' : 'was before'}`);
await sleep(300);
process.exit(0);
