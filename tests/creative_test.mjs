// Fly saved drawings into a creative world and compare every block. Usage: node tests/creative_test.mjs <world> x z name [name...]
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { parseDesign, expand, unreachable } from '../mindcraft/src/agent/building/design.js';
import { layoutCells } from '../mindcraft/src/agent/building/build.js';
import { decorate, rotate, frontDoor } from '../mindcraft/src/agent/building/details.js';
import { Flyer } from '../mindcraft/src/agent/building/creative.js';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const need = createRequire(path.join(ROOT, 'mindcraft', 'package.json')), mineflayer = need('mineflayer'), Vec3 = need('vec3');
const [world, x0, z0, ...names] = process.argv.slice(2);
const con = c => fs.appendFileSync(path.join(ROOT, 'swarm/runs', world, 'console.txt'), c + '\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const bot = mineflayer.createBot({ host: '127.0.0.1', port: 55951, username: 'mason_1', auth: 'offline', version: '1.21.6' });
bot.on('kicked', r => console.log('kicked', JSON.stringify(r))); bot.on('error', e => console.log('error', e.message));
await new Promise(r => bot.once('spawn', r));
con('gamemode creative mason_1'); con(`tp mason_1 ${x0} 120 ${z0}`);
await sleep(5000);
const f = new Flyer(bot, { rate: 20 });
let x = +x0;
for (const [n, name] of names.entries()) {
    const d = parseDesign(fs.readFileSync(path.join(ROOT, 'tools/designs', `${name}.txt`), 'utf8'));
    d.details = ['shutters', 'flower_boxes', 'chimney', 'banners'];
    const door = frontDoor(d, unreachable(d, false).reached);
    const house = rotate(decorate(d, expand(d), { wood: 'oak', bush: 'oak_leaves' }), n);
    let y = process.argv.includes('--ground') ? 120 : 95; while (y > 40 && process.argv.includes('--ground') && (!bot.blockAt(new Vec3(x + 8, y, +z0 + 8)) || /air|leaves|log|grass$|flower|fern/.test(bot.blockAt(new Vec3(x + 8, y, +z0 + 8)).name))) y--;
    const work = layoutCells(house, new Vec3(x, y, +z0), 'oak');
    const t = Date.now(); const tick = setInterval(() => console.log('  ', f.placed, f.broken, bot.entity.position.floored().toString(), f.last?.toString()), 4000); const r = await f.build(work); clearInterval(tick);
    const why = {}; for (const w of r.wrong) { const b = bot.blockAt(w.pos); const k = `${w.block}${w.facing ? ' ' + w.facing : ''}${w.half ? ' ' + w.half : ''}${w.open ? ' open' : ''} is ${b?.name} ${JSON.stringify(b?.getProperties())}`; why[k] = (why[k] || 0) + 1; }
    console.log(name, 'door', JSON.stringify(door), `${r.done}/${r.total} in ${Math.round((Date.now() - t) / 1000)}s`, why);
    x += house.width + 8;
}
bot.quit(); process.exit(0);
