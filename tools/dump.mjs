// Read a piece of a running world into a file for shot.py. Usage: node tools/dump.mjs out.json x0 z0 x1 z1 [--port 55951]
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const need = createRequire(path.join(ROOT, 'mindcraft', 'package.json')), mineflayer = need('mineflayer'), Vec3 = need('vec3');
const a = process.argv.slice(2), port = a.includes('--port') ? +a[a.indexOf('--port') + 1] : 55951, world = a.includes('--world') ? a[a.indexOf('--world') + 1] : 'sandbox';
const [out, x0, z0, x1, z1] = [a[0], ...a.slice(1, 5).map(Number)];
const con = c => fs.appendFileSync(path.join(ROOT, 'swarm/runs', world, 'console.txt'), c + '\n');
const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function dump(bot, file, x0, z0, x1, z1, goTo) {
    const palette = new Map(), blocks = [];
    const cell = 96;
    for (let cx = x0; cx <= x1; cx += cell) for (let cz = z0; cz <= z1; cz += cell) {
        const ex = Math.min(x1, cx + cell - 1), ez = Math.min(z1, cz + cell - 1);
        await goTo((cx + ex) >> 1, (cz + ez) >> 1);
        for (let t = 0; t < 80 && ![[cx, cz], [ex, cz], [cx, ez], [ex, ez]].every(([x, z]) => bot.blockAt(new Vec3(x, 60, z))); t++) await sleep(150);
        const read = (x, y, z) => bot.world.getBlockStateId(new Vec3(x, y, z)) || 0;
        const solid = new Map(), full = id => { if (!solid.has(id)) { const b = bot.blockAt(new Vec3(0, 0, 0)) && need('prismarine-block')(bot.registry).fromStateId(id, 0); solid.set(id, b && !b.transparent && b.boundingBox === 'block' && b.shapes.length === 1 && JSON.stringify(b.shapes[0]) === '[0,0,0,1,1,1]'); } return solid.get(id); };
        for (let x = cx; x <= ex; x++) for (let z = cz; z <= ez; z++) {
            let buried = 0;
            for (let y = 170; y > 40 && buried < 4; y--) {
                const s = read(x, y, z);
                if (!s) continue;
                const hid = full(read(x, y + 1, z)) && full(read(x + 1, y, z)) && full(read(x - 1, y, z)) && full(read(x, y, z + 1)) && full(read(x, y, z - 1));
                if (hid) { if (full(s)) buried++; continue; }
                buried = 0;
                if (!palette.has(s)) { const b = need('prismarine-block')(bot.registry).fromStateId(s, 0); palette.set(s, { n: palette.size, name: b.name, ...b.getProperties() }); }
                blocks.push([x - x0, y, z - z0, palette.get(s).n]);
            }
        }
    }
    fs.writeFileSync(file, JSON.stringify({ w: x1 - x0 + 1, d: z1 - z0 + 1, palette: [...palette.values()], blocks }));
    return blocks.length;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const bot = mineflayer.createBot({ host: '127.0.0.1', port, username: 'camera', auth: 'offline', version: '1.21.6' });
    await new Promise(r => bot.once('spawn', r));
    bot.physicsEnabled = false;
    con('gamemode spectator camera');
    const n = await dump(bot, out, x0, z0, x1, z1, async (x, z) => { con(`tp camera ${x} 130 ${z}`); await sleep(2500); });
    console.log(n, 'blocks');
    bot.quit(); process.exit(0);
}
