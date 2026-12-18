// Count blocks in a box on the live server: node tests/inspect_area.mjs x y z radius height
import { createRequire } from 'module';
const require = createRequire(new URL('../mindcraft/package.json', import.meta.url));
const mineflayer = require('mineflayer'); const { Vec3 } = require('vec3');
const [x, y, z, r = 5, h = 5] = process.argv.slice(2).map(Number);
const bot = mineflayer.createBot({ host: '127.0.0.1', port: 55916, username: 'inspector', version: '1.21.6' });
bot.once('spawn', async () => {
  await bot.waitForChunksToLoad?.().catch(() => {});
  await new Promise(res => setTimeout(res, 3000));
  const counts = {}; const layers = [];
  for (let dy = -1; dy <= h; dy++) {
    let row = '';
    for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
      const b = bot.blockAt(new Vec3(x + dx, y + dy, z + dz));
      const n = b ? b.name : 'unloaded';
      if (n !== 'air' && n !== 'grass_block' && n !== 'dirt' && n !== 'short_grass') counts[n] = (counts[n] || 0) + 1;
    }
  }
  for (let dy = 0; dy <= 3; dy++) {
    let grid = `y=${y + dy}\n`;
    for (let dz = -r; dz <= r; dz++) { for (let dx = -r; dx <= r; dx++) { const n = bot.blockAt(new Vec3(x + dx, y + dy, z + dz))?.name || '?'; grid += n.includes('planks') ? '#' : n.includes('door') ? 'D' : n === 'air' ? '.' : n.includes('log') ? 'L' : n.includes('leaves') ? '*' : '~'; } grid += '\n'; }
    layers.push(grid);
  }
  console.log(counts); console.log(layers.join(''));
  bot.quit(); setTimeout(() => process.exit(0), 300);
});
bot.on('error', e => { console.log('error', e.message); process.exit(1); });
