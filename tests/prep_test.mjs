// Spares: does it see that its pickaxe is nearly through, make the next one before it breaks, and keep the spare? Usage: node tests/prep_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55973, dir = path.join(ROOT, 'testserver', 'prep');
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
const { coachContext } = await import('../mindcraft/src/agent/coach.js');
const says = () => coachContext(bot).split('\n').find(l => l.startsWith('SPARES')) ?? '(no spares line)';
const { ActionManager } = await import('../mindcraft/src/agent/action_manager.js');
const { initModes } = await import('../mindcraft/src/agent/modes.js');
const agent = { bot, name: 'leader', shut_up: true, prompter: { getInitModes: () => null }, self_prompter: { isActive: () => false, stopLoop() {} }, history: { add() {} }, handleMessage() {}, openChat() {}, cleanKill: m => console.log(m),
    isIdle() { return !this.actions.executing; }, clearBotLogs() { bot.output = ''; bot.interrupt_code = false; },
    requestInterrupt() { bot.interrupt_code = true; bot.stopDigging(); bot.collectBlock.cancelTask(); bot.pathfinder.stop(); bot.pvp.stop(); } };
agent.actions = new ActionManager(agent); initModes(agent);
for (const m of ['self_preservation', 'self_defense', 'cowardice', 'unstuck', 'night_shelter', 'hunting', 'foraging', 'cooking', 'loot_chests', 'tidy_bags', 'item_collecting', 'torch_placing', 'elbow_room', 'idle_staring', 'cheat']) { try { bot.modes.setOn(m, false); } catch { /* not there */ } }
await fresh(0, 'stone_pickaxe[damage=121]', 'stone_sword', 'oak_log 1', 'cobblestone 4'); await sleep(500);
check('sees the wear', survival.pickUses(bot) === 10 && /10 blocks left/.test(says()), `${survival.pickUses(bot)} uses left | ${says()}`);
await fresh(0, 'stone_pickaxe', 'stone_sword', 'oak_log 12', 'cobblestone 30', 'bread 9'); await sleep(500);
check('quiet when well packed', says() === '(no spares line)', says());
await fresh(0, 'stone_pickaxe[damage=121]', 'stone_sword', 'oak_log 6', 'cobblestone 30', 'bread 9'); await sleep(500);
const t0 = Date.now(), mine = setInterval(() => bot.modes.update().catch(e => console.log('REFLEX', e.message)), 300);
while (Date.now() - t0 < 60000 && count('stone_pickaxe') < 2) await sleep(300);
clearInterval(mine); await sleep(2500);
check('makes the next one from logs before it breaks', count('stone_pickaxe') === 2, `${count('stone_pickaxe')} stone pickaxes after ${secs(t0)}, ${survival.pickUses(bot)} uses, ${count('oak_log')} logs left ${bot.output}`);
await fresh(0, 'iron_pickaxe', 'stone_pickaxe 1', 'wooden_pickaxe'); await sleep(500);
const junk = survival.junkList(bot).map(j => j.join(' x')).join(', ');
check('keeps the spare stone pickaxe beside an iron one', !/stone_pickaxe/.test(junk) && /wooden_pickaxe/.test(junk), `junk: ${junk}`);

console.log(bad ? `${bad} failed` : 'all passed');
server.kill(); process.exit(bad ? 1 : 0);
