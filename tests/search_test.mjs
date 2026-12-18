// Searching for blocks that can not be reached, and not searching the same place twice. Usage: node tests/search_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55989, dir = path.join(ROOT, 'testserver', 'search');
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


const at = () => bot.entity.position.floored().toString();
const look = async (type, range = 100) => { bot.output = ''; const t = Date.now(); let r; try { r = await skills.goToNearestBlock(bot, type, 4, range); } catch (e) { r = e.message; } return { r, s: (Date.now() - t) / 1000, o: bot.output, d: `${r}, ${((Date.now() - t) / 1000).toFixed(1)} s, at ${at()} | ${bot.output}` }; };
const clean = async x => { await fresh(x); bot.missedSpots = []; bot.searched = {}; };
cmd('give leader stone_pickaxe'); cmd('gamerule randomTickSpeed 0');
let r;
// a log sealed in bedrock 6 blocks away, and one in the open at 40
cmd('forceload add -64 -64 120 64'); await sleep(1500);
await clean(0);
cmd('fill 12 -60 -6 24 -50 6 bedrock'); cmd('setblock 18 -56 0 oak_log'); await sleep(1500);
r = await look('oak_log'); check('a sealed log is reported, not called reached', r.r === false && /Could not get to the oak_log/.test(r.o), r.d);
r = await look('oak_log'); check('the same sealed log is not tried twice', r.r === false && r.s < 3 && /Not trying again/.test(r.o), r.d);
cmd('setblock 40 -60 0 oak_log'); await sleep(1000); bot.missedSpots = [];
r = await look('oak_log', 60); check('goes on to the next log', r.r === true, r.d);
await clean(0); cmd('setblock 40 -60 0 birch_log'); await sleep(1000);
r = await look('oak_log', 60); check('takes birch when the oak can not be reached', r.r === true && /birch_log/.test(r.o), r.d);
cmd('setblock 40 -60 0 air'); cmd('fill 12 -60 -6 24 -50 6 air'); await sleep(1000);
await clean(0); r = await look('oak_log'); check('none: says nothing was searched yet', r.r === false && /any direction/.test(r.o), r.d);
cmd('fill 4 -60 8 4 -58 8 birch_log'); await sleep(1000); bot.output = ''; await skills.collectBlock(bot, 'oak_log', 3);
check('collects birch when asked for oak', count('birch_log') === 3 && /3 birch_log/.test(bot.output), `birch ${count('birch_log')} | ${bot.output}`);
cmd('clear leader'); cmd('fill 4 -60 8 4 -58 8 dark_oak_log'); cmd('setblock 20 -60 8 oak_log'); await sleep(1000); bot.output = ''; await skills.collectBlock(bot, 'oak_log', 3);
check('dark oak beside it, oak further off: takes the dark oak', count('dark_oak_log') === 3 && count('oak_log') === 0, `dark oak ${count('dark_oak_log')}, oak ${count('oak_log')} | ${bot.output}`); cmd('setblock 20 -60 8 air');
bot.output = ''; cmd('clear leader'); await sleep(800); await skills.craftRecipe(bot, 'crafting_table', 1); check('does not ask for oak', !/oak/.test(bot.output), bot.output);
cmd('tp leader 100.5 -60 0.5'); await sleep(2500); r = await look('oak_log', 60); check('none: knows west was searched', /blocks west of here/.test(r.o) && /Not looked yet: north, south, east/.test(r.o), r.d);
bot.output = ''; cmd('summon sheep 105 -60 5'); await sleep(1500); let ok = await skills.goToNearestEntity(bot, 'cow', 4, 300); check('no cow, names another animal to eat', !ok && /sheep/.test(bot.output), bot.output);
for (const a of ['sheep', 'pig', 'cow', 'chicken', 'rabbit']) cmd(`kill @e[type=${a}]`); await sleep(1500); bot.output = ''; ok = await skills.goToNearestEntity(bot, 'cow', 4, 300); check('no animals at all', !ok && /animal to eat in 100 blocks/.test(bot.output), bot.output);
console.log(bad ? `${bad} failed` : 'all passed');
bot.quit(); server.kill(); setTimeout(() => process.exit(bad ? 1 : 0), 500);
