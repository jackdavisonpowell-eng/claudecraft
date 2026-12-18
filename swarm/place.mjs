// Joins once as every bot with a bare client so the datapack can move it to its start, then leaves.
// A real bot that gets teleported hundreds of blocks in its first second never sees blocks around it.
// Usage: node swarm/place.mjs <port> <name> <count>
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
const require = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'mindcraft', 'package.json'));
const mineflayer = require('mineflayer');
const [port, name, count] = process.argv.slice(2);
const one = i => new Promise(resolve => {
    const bot = mineflayer.createBot({ host: '127.0.0.1', port: Number(port), username: `${name}_${i}`, version: '1.21.6', auth: 'offline' });
    const done = msg => { clearTimeout(t); try { bot.quit(); } catch { /* gone */ } console.log(`${name}_${i} ${msg}`); setTimeout(resolve, 500); };
    const t = setTimeout(() => done('TIMEOUT'), 60000);
    bot.on('error', e => done('ERROR ' + e.message));
    bot.once('spawn', async () => {
        let p = bot.entity.position.clone(), still = 0;
        while (still < 8) { // 4 s without a jump means the teleport has landed
            await new Promise(r => setTimeout(r, 500));
            still = bot.entity.position.distanceTo(p) < 8 ? still + 1 : 0;
            p = bot.entity.position.clone();
        }
        const below = bot.blockAt(p.offset(0, -0.5, 0));
        done(`start ${Math.round(p.x)},${Math.round(p.y)},${Math.round(p.z)} on ${below?.name} biome ${bot.registry.biomes[below?.biome?.id]?.name ?? '?'}`);
    });
});
for (let i = 1; i <= count; i += 4) await Promise.all([0, 1, 2, 3].map(k => i + k).filter(n => n <= count).map(one));
process.exit(0);
