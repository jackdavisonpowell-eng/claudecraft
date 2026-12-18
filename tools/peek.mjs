// Print the blocks around one spot of a running world, layer by layer. Usage: node tools/peek.mjs x y z [radius] [--port 55951] [--world sandbox]
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const need = createRequire(path.join(ROOT, 'mindcraft', 'package.json')), mineflayer = need('mineflayer'), Vec3 = need('vec3');
const [x, y, z, r = 2] = process.argv.slice(2).filter(a => !isNaN(a)).map(Number), world = process.argv.includes('--world') ? process.argv[process.argv.indexOf('--world') + 1] : 'sandbox';
const bot = mineflayer.createBot({ host: '127.0.0.1', port: process.argv.includes("--port") ? +process.argv[process.argv.indexOf("--port") + 1] : 55951, username: 'camera2', auth: 'offline', version: '1.21.6', viewDistance: 4 });
await new Promise(ok => bot.once('spawn', ok));
for (const c of ['gamemode spectator camera2', `tp camera2 ${x} ${y + 3} ${z}`]) fs.appendFileSync(path.join(ROOT, 'swarm/runs', world, 'console.txt'), c + '\n');
await new Promise(ok => setTimeout(ok, 4000));
for (let dy = -1; dy <= 2; dy++) { console.log('y', y + dy); for (let dz = -r; dz <= r; dz++) console.log(Array.from({ length: 2 * r + 1 }, (_, i) => { const b = bot.blockAt(new Vec3(x - r + i, y + dy, z + dz)), p = b?.getProperties() || {}; return `${b?.name}${p.facing ? ':' + p.facing[0] : ''}${p.half ? ':' + p.half[0] : ''}`.padEnd(24).slice(0, 24); }).join('')); }
bot.quit(); process.exit(0);
