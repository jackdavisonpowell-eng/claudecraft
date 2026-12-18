// Repro: give logs, craft planks, craft sticks, report inventory each step.
// Usage: node tests/craft_repro.mjs [port]
import { createRequire } from 'module';
const require = createRequire(process.env.MF_FROM || new URL('../mindcraft/package.json', import.meta.url));
const mineflayer = require('mineflayer');
const port = Number(process.argv[2] || 55917);
const bot = mineflayer.createBot({ host: '127.0.0.1', port, username: 'testbot', version: '1.21.6' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const id = n => bot.registry.itemsByName[n].id;
const show = tag => {
  const items = bot.inventory.items().map(i => `${i.name}x${i.count}@${i.slot}`).join(' ');
  console.log(`[${tag}] items: ${items || '(none)'} | count(oak_planks)=${bot.inventory.count(id('oak_planks'))}`);
};
async function craft(name, n) {
  const rs = bot.recipesFor(id(name), null, 1, null);
  console.log(`recipesFor(${name}) -> ${rs.length}`);
  if (!rs.length) return;
  try { await bot.craft(rs[0], n, null); console.log(`craft ${name} ok`); }
  catch (e) { console.log(`craft ${name} threw: ${e.message}`); }
}
bot.once('spawn', async () => {
  console.log('mineflayer', require('mineflayer/package.json').version);
  await sleep(1500);
  bot.chat('/clear'); await sleep(800);
  bot.chat('/give testbot oak_log 4'); await sleep(1500);
  show('after give');
  await craft('oak_planks', 2); await sleep(1000); show('after planks x2');
  await craft('oak_planks', 2); await sleep(1000); show('after planks x2 again');
  await craft('stick', 1); await sleep(1000); show('after stick');
  bot.quit(); setTimeout(() => process.exit(0), 500);
});
bot.on('kicked', r => { console.log('kicked', r); process.exit(1); });
bot.on('error', e => { console.log('error', e.message); process.exit(1); });
