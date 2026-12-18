// A full bag on top of the pile from the last death: the valuable things first, junk out for them. Usage: node tests/gear_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55969, dir = path.join(ROOT, 'testserver', 'gear');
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


cmd('gamemode survival leader'); cmd('gamerule doMobSpawning false'); cmd('time set day');
const nether = await import('../mindcraft/src/agent/library/nether.js'), coach = await import('../mindcraft/src/agent/coach.js');
fs.rmSync('./bots/leader/coach.json', { force: true });
await fresh(0);
const { ActionManager } = await import('../mindcraft/src/agent/action_manager.js');
const { initModes } = await import('../mindcraft/src/agent/modes.js');
const agent = { bot, name: 'leader', shut_up: true, prompter: { getInitModes: () => null }, self_prompter: { isActive: () => false, stopLoop() {} }, history: { add() {} }, handleMessage() {}, openChat() {}, cleanKill: m => console.log(m),
    isIdle() { return !this.actions.executing; }, clearBotLogs() { bot.output = ''; bot.interrupt_code = false; },
    requestInterrupt() { bot.interrupt_code = true; bot.stopDigging(); bot.collectBlock.cancelTask(); bot.pathfinder.stop(); bot.pvp.stop(); } };
agent.actions = new ActionManager(agent); initModes(agent);
for (const m of ['idle_staring', 'cheat', 'cowardice', 'unstuck']) bot.modes.setOn(m, false);
let busy = false; const cuts = {}; let last = '';
setInterval(async () => { if (!busy) { busy = true; try { await Promise.race([bot.modes.update(), sleep(5000)]); } catch (e) { console.log('REFLEX', e.message); } busy = false; } const l = agent.actions.currentActionLabel; if (l !== last && l?.startsWith('mode:')) cuts[l] = (cuts[l] ?? 0) + 1; last = l; }, 100);

const JUNK = ['granite', 'diorite', 'andesite', 'feather', 'brown_wool', 'rail', 'egg', 'string', 'lapis_lazuli', 'wheat_seeds', 'basalt', 'leather', 'name_tag', 'phantom_membrane', 'oak_slab', 'poppy', 'dandelion', 'allium', 'lilac', 'peony', 'sugar', 'paper', 'book', 'redstone', 'gunpowder', 'bone', 'sand', 'gravel', 'calcite', 'tuff'];
for (const j of ['stone_sword', 'stone_pickaxe', 'cobblestone 64', 'coal 19', 'crafting_table', 'oak_log 9', ...JUNK.map(n => n + ' 5')]) cmd(`give leader ${j}`);
await sleep(1500);
const PILE = ['blaze_rod', 'diamond_pickaxe', 'shield', 'iron_helmet', 'bucket', 'flint_and_steel'];
coach.remember(bot, 'drop', { x: 14, y: -60, z: 0, dim: 'overworld', worth: 50, t: Date.now(), items: 'things', tries: 0 }); coach.watch(bot);
PILE.forEach((n, i) => cmd(`summon item ${12 + i}.5 -60 ${(i % 3) * 2 - 2}.5 {Item:{id:"minecraft:${n}",count:${n === 'blaze_rod' ? 6 : 1}}}`));
console.log('empty slots', bot.inventory.emptySlotCount());
await agent.actions.runAction('action:goToCoordinates', () => skills.goToPosition(bot, 14, -60, 0, 1));
for (let t = 0; t < 45 && coach.recall(bot, 'drop'); t++) await sleep(1000);
const has = n => count(n) + (bot.inventory.slots.slice(5, 9).concat(bot.inventory.slots[45]).some(i => i?.name === n) ? 1 : 0);
check('all the gear back with a full bag', PILE.every(n => has(n)) && count('blaze_rod') === 6, PILE.map(n => `${n} ${has(n)}`).join(', ') + ` | drop ${JSON.stringify(coach.recall(bot, 'drop'))} reflexes ${JSON.stringify(cuts)} | ${bot.output.slice(-300)}`);
check('and kept its own tools', has('stone_sword') && count('coal') && count('oak_log'), '');
// walled in by its own blocks, the gear three blocks outside (solo_3 left 12 blaze powder and its diamond sword that way)
await fresh(60, 'stone_pickaxe', 'stone_sword');
cmd('fill 59 -61 -1 61 -57 1 cobblestone'); cmd('fill 60 -60 0 60 -59 0 air'); cmd('tp leader 60.5 -60 0.5');
for (const [i, n] of ['blaze_powder', 'diamond_sword'].entries()) cmd(`summon item 63.5 -60 ${i}.5 {Item:{id:"minecraft:${n}",count:${i ? 1 : 12}}}`);
await sleep(500);
coach.remember(bot, 'drop', { x: 63, y: -60, z: 0, dim: 'overworld', worth: 25, t: Date.now(), items: 'things', tries: 0 });
for (let t = 0; t < 60 && !(count('blaze_powder') === 12 && count('diamond_sword')); t++) await sleep(1000);
check('digs out of its own walls for its gear', count('blaze_powder') === 12 && count('diamond_sword'), `${count('blaze_powder')} blaze powder, ${count('diamond_sword')} diamond sword | ${bot.output.slice(-260)}`);
console.log(bad ? `${bad} failed` : 'all passed');
server.kill(); process.exit(bad ? 1 : 0);
