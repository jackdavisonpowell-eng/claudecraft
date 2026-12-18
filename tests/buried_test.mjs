// Sand and gravel falling on the bot's head. Usage: node tests/buried_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55993, dir = path.join(ROOT, 'testserver', 'buried');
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


// the real reflexes run, like in the game
const { ActionManager } = await import('../mindcraft/src/agent/action_manager.js');
const { initModes } = await import('../mindcraft/src/agent/modes.js');
const agent = { bot, name: 'leader', shut_up: true, prompter: { getInitModes: () => null }, self_prompter: { isActive: () => false, stopLoop() {} }, history: { add() {} }, handleMessage() {}, openChat() {}, cleanKill: m => console.log('KILLED', m),
    isIdle() { return !this.actions.executing; }, clearBotLogs() { bot.output = ''; bot.interrupt_code = false; },
    requestInterrupt() { bot.interrupt_code = true; bot.stopDigging(); bot.collectBlock.cancelTask(); bot.pathfinder.stop(); bot.pvp.stop(); } };
agent.actions = new ActionManager(agent); initModes(agent);
for (const m of ['idle_staring', 'cheat', 'cowardice', 'night_shelter', 'hunting', 'foraging']) bot.modes.setOn(m, false);
let busy = false; setInterval(async () => { if (busy || bot.health <= 0) return; busy = true; try { await Promise.race([bot.modes.update(), sleep(5000)]); } catch (e) { console.log('REFLEX', e.message); } busy = false; }, 300);
let died = false; bot.on('death', () => { died = true; }); cmd('gamerule doImmediateRespawn true'); cmd('gamerule keepInventory true'); cmd('gamerule naturalRegeneration false');
const buried = async (name, x, block, high, items, walls = 'stone') => {
    cmd('gamemode creative leader'); await fresh(x, ...items); cmd(`fill ${x - 2} -60 -2 ${x + 2} -50 2 ${walls}`); cmd(`fill ${x} -60 0 ${x} -50 0 air`); cmd('effect give leader instant_health 1 5'); cmd('gamemode survival leader'); cmd(`tp leader ${x}.5 -60 0.5`); await sleep(900);
    died = false; const from = bot.health; cmd(`fill ${x} -57 0 ${x} ${-58 + high} 0 ${block}`); const t = Date.now(); await sleep(1500);
    while (Date.now() - t < 25000 && !died && survival.headStuck?.(bot) !== null && bot.blockAt(bot.entity.position.offset(0, 1.62, 0))?.boundingBox === 'block') await sleep(100);
    const took = secs(t); await sleep(1500); check(name, !died && bot.blockAt(bot.entity.position.offset(0, 1.62, 0))?.boundingBox !== 'block', `${died ? 'DIED' : `health ${from.toFixed(0)} -> ${bot.health.toFixed(0)}`}, ${took}`);
};
await buried('1 gravel, bare hands', 300, 'gravel', 2, []);
await buried('3 gravel, stone shovel', 320, 'gravel', 4, ['stone_shovel']);
await buried('8 gravel, bare hands', 330, 'gravel', 8, []);
await buried('5 sand, iron pickaxe in hand', 340, 'sand', 6, ['iron_pickaxe']);
cmd('gamemode creative leader'); await fresh(360); cmd('gamemode survival leader'); await sleep(500); died = false;
cmd('effect give leader instant_health 1 5'); await sleep(800); const had = bot.health; cmd('setblock 360 -57 0 gravel'); cmd('setblock 360 -56 0 gravel'); await sleep(6000);
check('in the open', !died && bot.health > had - 4, `health ${had.toFixed(0)} -> ${bot.health.toFixed(0)}`);
console.log(bad ? `${bad} failed` : 'all passed');
bot.quit(); server.kill(); setTimeout(() => process.exit(bad ? 1 : 0), 500);
