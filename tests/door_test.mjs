// Can a survival player walk into the houses of a town? Usage: node tests/door_test.mjs <world> <town> [how many]
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const need = createRequire(path.join(ROOT, 'mindcraft', 'package.json')), mineflayer = need('mineflayer'), pf = need('mineflayer-pathfinder'), Vec3 = need('vec3');
const [world, x0, z0, x1, z1, y = 64] = process.argv.slice(2);
const con = c => fs.appendFileSync(path.join(ROOT, 'swarm/runs', world, 'console.txt'), c + '\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const bot = mineflayer.createBot({ host: '127.0.0.1', port: 55951, username: 'walker', auth: 'offline', version: '1.21.6', viewDistance: 6 });
bot.loadPlugin(pf.pathfinder);
await new Promise(r => bot.once('spawn', r));
con('gamemode survival walker');
con(`tp walker ${(+x0 + +x1) >> 1} 100 ${(+z0 + +z1) >> 1}`); con('effect give walker slow_falling 20 1');
await sleep(9000);
const doors = bot.findBlocks({ matching: b => /_door$/.test(b.name), maxDistance: 70, count: 60 }).filter(p => p.x >= +x0 && p.x <= +x1 && p.z >= +z0 && p.z <= +z1 && bot.blockAt(p).getProperties().half === 'lower');
console.log(doors.length, 'doors');
const D = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };
const m = new pf.Movements(bot);
Object.assign(m, { canDig: false, canOpenDoors: true, allow1by1towers: false, scafoldingBlocks: [], allowParkour: false });
let ok = 0, n = 0;
for (const p of doors) {
    const b = bot.blockAt(p), [dx, dz] = D[b.getProperties().facing];
    const roofed = q => { for (let k = 2; k < 12; k++) if (bot.blockAt(q.offset(0, k, 0))?.boundingBox === 'block') return true; return false; };
    const a = p.offset(dx, 0, dz), c = p.offset(-dx, 0, -dz), [out, inn] = roofed(a) && !roofed(c) ? [c, a] : [a, c];
    con(`tp walker ${out.x + 0.5} ${out.y + 0.2} ${out.z + 0.5}`);
    await sleep(700);
    bot.pathfinder.setMovements(m);
    const t = Date.now(), open0 = b.getProperties().open;
    let err = '';
    await Promise.race([bot.pathfinder.goto(new pf.goals.GoalBlock(inn.x, inn.y, inn.z)).catch(e => { err = e.name + ' ' + e.message; }), sleep(8000).then(() => { err ||= 'too slow'; })]);
    bot.pathfinder.setGoal(null);
    const in1 = bot.entity.position.distanceTo(inn.offset(0.5, 0, 0.5)) < 1;
    n++; if (in1) ok++;
    console.log(in1 ? 'in ' : 'NOT', b.name, `${p}`, 'facing', b.getProperties().facing, 'open', open0, '->', bot.blockAt(p).getProperties().open, `${((Date.now() - t) / 1000).toFixed(1)}s`, err, in1 ? '' : `at ${bot.entity.position} outside is ${bot.blockAt(out)?.name}, inside ${bot.blockAt(inn)?.name}, below ${bot.blockAt(inn.offset(0, -1, 0))?.name}`);
}
console.log(`${ok} of ${n} doors walked through`);
bot.quit(); process.exit(0);
