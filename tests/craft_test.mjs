// Crafting with a full bag, two crafts at once, and materials left in the 2x2 grid. Usage: node tests/craft_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55987, dir = path.join(ROOT, 'testserver', 'craft');
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false',
    'enforce-secure-profile=false', 'level-type=minecraft\\:flat', 'difficulty=normal', 'spawn-monsters=false', 'spawn-animals=false', 'view-distance=4', 'spawn-protection=0'].join('\n') + '\n');
const server = spawn(JAVA, ['-Xmx1G', '-jar', path.join(ROOT, 'server', 'server.jar'), 'nogui'], { cwd: dir });
let slog = '';
server.stdout.on('data', d => { slog += d; });
const cmd = c => server.stdin.write(c + '\n');
while (!slog.includes('Done (')) await sleep(300);

process.chdir(path.join(ROOT, 'mindcraft'));
const settings = await import('../mindcraft/src/agent/settings.js');
settings.setSettings({ host: '127.0.0.1', port: PORT, auth: 'offline', minecraft_version: '1.21.6', blocked_actions: [] });
const mc = await import('../mindcraft/src/utils/mcdata.js');
const skills = await import('../mindcraft/src/agent/library/skills.js');
const survival = await import('../mindcraft/src/agent/survival.js');
await import('../mindcraft/src/agent/modes.js');
await import('../mindcraft/src/agent/agent.js');
const bot = mc.initBot('leader');
bot.output = '';
bot.modes = { isOn: () => false, pause() {}, unpause() {} };
await new Promise(r => bot.once('spawn', r));
await bot.waitForChunksToLoad();
bot.autoEat.disable?.();
let bad = 0;
const check = (name, ok, detail) => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} | ${String(detail).trim().replace(/\n/g, ' / ')}`); };

const count = n => bot.inventory.items().filter(i => i.name === n).reduce((c, i) => c + i.count, 0);
const secs = t0 => `${((Date.now() - t0) / 1000).toFixed(0)} s`;
const fresh = async (x, ...items) => { bot.pathfinder.setGoal(null); bot.clearControlStates(); cmd('clear leader'); cmd('kill @e[type=item]'); cmd(`tp leader ${x}.5 -60 0.5`); await sleep(1500); for (const i of items) cmd(`give leader ${i}`); await sleep(1200); bot.output = ''; };
cmd('op leader'); cmd('gamerule doDaylightCycle false');


// 36 slots of junk that do not stack with anything we craft
const JUNK = ['dirt', 'diorite', 'granite', 'andesite', 'gravel', 'sand', 'tuff', 'basalt', 'calcite', 'netherrack', 'clay', 'mud', 'glass', 'bone', 'string', 'feather', 'flint', 'leather', 'wheat', 'paper', 'sugar', 'egg', 'brick', 'book', 'bowl', 'apple', 'bread', 'potato', 'carrot', 'beetroot', 'melon_seeds', 'pumpkin_seeds', 'ink_sac', 'slime_ball', 'gunpowder', 'redstone'];
const grid = () => bot.inventory.slots.slice(0, 5).filter(Boolean).map(i => `${i.name}x${i.count}`).join(',') || 'empty';
const bag = () => `planks ${count('oak_planks')}, logs ${count('oak_log')}, sticks ${count('stick')}, grid ${grid()}, cursor ${bot.inventory.selectedItem?.name ?? 'empty'}`;
const craft = async (name, n = 1) => { bot.output = ''; let err = ''; try { await skills.craftRecipe(bot, name, n); } catch (e) { err = e.message; } return `${err} ${bot.output}`; };
let out;

await fresh(0, 'oak_log 3'); out = await craft('oak_planks'); await sleep(800);
check('planks with room', count('oak_planks') === 4 && count('oak_log') === 2 && grid() === 'empty', `${bag()} | ${out}`);

await fresh(0, ...JUNK.slice(0, 35), 'oak_log 3'); out = await craft('oak_planks'); await sleep(3500);
check('planks with a full bag', count('oak_planks') === 4 && grid() === 'empty', `${bag()} | ${out}`);

await fresh(0, ...JUNK.slice(0, 35), 'oak_log 3'); out = ''; for (let i = 0; i < 3; i++) { out += await craft('oak_planks'); await sleep(400); } out += await craft('stick'); await sleep(2500);
check('planks then sticks, full bag, no pause', count('stick') >= 4 && grid() === 'empty', `${bag()} | ${out}`);

await fresh(0, 'oak_log 6'); out = (await Promise.all([craft('oak_planks'), craft('oak_planks')])).join(' + '); await sleep(1200);
check('a reflex and the model craft at once', count('oak_planks') === 8 && count('oak_log') === 4 && grid() === 'empty', `${bag()} | ${out}`);

await fresh(0, 'oak_log 6', 'dirt 10', 'diorite 10'); out = (await Promise.all([craft('oak_planks'), bot.toss(mc.getItemId('dirt'), null, 10).catch(e => e.message)])).join(' + '); await sleep(1200);
check('a toss lands in the middle of a craft', count('oak_planks') === 4 && grid() === 'empty', `${bag()} | ${out}`);

await fresh(0, 'oak_log 3'); await bot.clickWindow(bot.inventory.items()[0].slot, 0, 0); await bot.clickWindow(1, 0, 0); await sleep(600);
const stuck = grid(); out = await craft('oak_planks'); await sleep(800);
check('logs left in the grid are still usable', count('oak_planks') === 4 && grid() === 'empty', `grid was ${stuck}, now ${bag()} | ${out}`);

await fresh(0, 'crafting_table', 'iron_ingot 20', 'stick 4', 'iron_sword', 'iron_boots'); out = await craft('iron_sword'); await sleep(500);
check('says a second sword is a spare and what armor is missing', /That is a spare/.test(out) && /helmet \(5 ingots\), chestplate \(8 ingots\), leggings \(7 ingots\)/.test(out) && /18 iron_ingot/.test(out), out);
console.log(bad ? `${bad} failed` : 'all passed');
bot.quit(); server.kill(); setTimeout(() => process.exit(bad ? 1 : 0), 500);
