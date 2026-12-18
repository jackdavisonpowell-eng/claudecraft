// Through the portal and back while chores and an angry zombie want its attention: they used to pull it out of the portal. Usage: node tests/trip_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55972, dir = path.join(ROOT, 'testserver', 'trip');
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
cmd('fill 10 -61 0 13 -57 0 obsidian'); cmd('fill 11 -60 0 12 -58 0 air'); await fresh(6, 'iron_sword'); cmd('setblock 11 -60 0 fire'); await sleep(1500);
const { ActionManager } = await import('../mindcraft/src/agent/action_manager.js');
const { initModes } = await import('../mindcraft/src/agent/modes.js');
const agent = { bot, name: 'leader', shut_up: true, prompter: { getInitModes: () => null }, self_prompter: { isActive: () => false, stopLoop() {} }, history: { add() {} }, handleMessage() {}, openChat() {}, cleanKill: m => console.log(m),
    isIdle() { return !this.actions.executing; }, clearBotLogs() { bot.output = ''; bot.interrupt_code = false; },
    requestInterrupt() { bot.interrupt_code = true; bot.stopDigging(); bot.collectBlock.cancelTask(); bot.pathfinder.stop(); bot.pvp.stop(); } };
agent.actions = new ActionManager(agent); initModes(agent);
for (const m of ['idle_staring', 'cheat', 'cowardice', 'unstuck']) bot.modes.setOn(m, false);
let busy = false; const cuts = {}; let last = '';
setInterval(async () => { if (!busy) { busy = true; try { await Promise.race([bot.modes.update(), sleep(5000)]); } catch (e) { console.log('REFLEX', e.message); } busy = false; } const l = agent.actions.currentActionLabel; if (l !== last && l?.startsWith('mode:')) cuts[l] = (cuts[l] ?? 0) + 1; last = l; }, 100);
const trip = async to => { const t = Date.now(); let tries = 0, said = ''; while (coach.dimension(bot) !== to && tries < 4) { tries++; const r = await agent.actions.runAction('action:usePortal', () => nether.usePortal(bot)); said = r.message ?? ''; await sleep(300); } return [coach.dimension(bot) === to && tries === 1, `${tries} tries, ${secs(t)}, reflexes ${JSON.stringify(cuts)} | ${said.slice(-200)}`]; };
// a bag nearly full of junk calls tidy_bags again and again
for (const j of ['granite', 'diorite', 'andesite', 'tuff', 'calcite', 'gravel', 'sand', 'poppy', 'dandelion', 'cornflower', 'allium', 'lilac', 'peony', 'oak_sapling', 'birch_sapling', 'oak_slab', 'oak_stairs', 'cobblestone_wall', 'wheat_seeds', 'bone', 'leather', 'feather', 'ink_sac', 'cooked_beef', 'iron_pickaxe', 'string', 'paper', 'egg', 'book', 'sugar', 'wheat', 'redstone', 'coal']) cmd(`give leader ${j} 20`);
cmd('gamerule doMobSpawning false'); let [ok, d] = await trip('the_nether'); check('into the nether at the first try', ok, d);
await sleep(3000); for (const k in cuts) delete cuts[k];
cmd('execute at leader run summon zombie ~4 ~ ~ {IsBaby:0b}'); [ok, d] = await trip('overworld'); check('home at the first try with a zombie near', ok, d);
cmd('fill 38 -60 -3 44 -55 3 stone'); bot.modes.setOn('self_defense', false); cmd('tp leader 6.5 -60 0.5'); await sleep(1500); bot.output = ''; await nether.huntPearls(bot, 1).catch(() => {}); check('hunting pearls underground: says to go up', /goToSurface/.test(bot.output) && /goToSurface/.test(coach.nextStep(bot)) === /pearls/.test(coach.nextStep(bot)), bot.output);
console.log(bad ? `${bad} failed` : 'all passed');
server.kill(); process.exit(bad ? 1 : 0);
