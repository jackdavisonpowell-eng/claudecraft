// Every action must let go when told to stop, without the bot leaving the game. No model, throwaway server.
// Usage: node tests/let_go_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55975, dir = path.join(ROOT, 'testserver', 'letgo');
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false',
    'enforce-secure-profile=false', 'level-type=minecraft\\:flat', 'spawn-monsters=false', 'view-distance=4'].join('\n') + '\n');
const server = spawn(JAVA, ['-Xmx1G', '-jar', path.join(ROOT, 'server', 'server.jar'), 'nogui'], { cwd: dir });
let slog = '';
server.stdout.on('data', d => { slog += d; });
const cmd = c => server.stdin.write(c + '\n');
while (!slog.includes('Done (')) await sleep(300);

process.chdir(path.join(ROOT, 'mindcraft'));
const settings = await import('../mindcraft/src/agent/settings.js');
settings.setSettings({ host: '127.0.0.1', port: PORT, auth: 'offline', minecraft_version: '1.21.6', blocked_actions: [] });
const mc = await import('../mindcraft/src/utils/mcdata.js');
const pf = (await import('../mindcraft/node_modules/mineflayer-pathfinder/index.js')).default;
const bot = mc.initBot('letgo');
await new Promise(r => bot.once('spawn', r));
await bot.waitForChunksToLoad();
await sleep(1000);

let bad = 0;
const check = (name, ok, detail) => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`); };

const skills = await import('../mindcraft/src/agent/library/skills.js');
const { ActionManager } = await import('../mindcraft/src/agent/action_manager.js');
bot.output = '';
bot.interrupt_code = false;
bot.modes = { isOn: () => false, pause() {}, unpause() {} };
let kills = 0;
const agent = {
    bot, name: 'letgo',
    cleanKill() { kills++; am.executing = false; },
    clearBotLogs() { bot.output = ''; bot.interrupt_code = false; },
    requestInterrupt() { bot.interrupt_code = true; bot.stopDigging(); bot.collectBlock.cancelTask(); bot.pathfinder.stop(); }, // as in agent.js
    isIdle: () => !am.executing,
};
const am = new ActionManager(agent);
async function stopAfter(name, delay, limit, fn) {
    kills = 0;
    const run = am.runAction(name, fn);
    await sleep(delay);
    const was = am.executing, t = Date.now();
    await am.stop();
    const ms = Date.now() - t;
    check(name, was && !kills && ms < limit, `let go after ${ms} ms, kills ${kills}${was ? '' : ', was already done'}`);
    await run;
    await sleep(500);
}
cmd('give letgo wooden_pickaxe');
cmd('fill ~ ~ ~ ~ ~ ~ air');
cmd('execute at letgo run fill ~3 ~ ~-3 ~9 ~3 ~3 stone');
await sleep(1500);
await stopAfter('digging a lot of stone', 4000, 3000, () => skills.collectBlock(bot, 'stone', 30));
await stopAfter('waiting for something that never comes', 500, 7500, () => new Promise(() => {}));

cmd('execute at letgo run summon item ~-3 ~ ~ {Item:{id:"minecraft:dirt",count:1},PickupDelay:32767}');
await sleep(1500);
const drop = bot.nearestEntity(e => e.name === 'item' && e.getDroppedItem?.()?.name === 'dirt');
const t0 = Date.now();
const got = await Promise.race([bot.collectBlock.collect(drop).then(() => 'done', e => e.name), sleep(20000).then(() => 'still waiting')]);
check('a drop that cannot be picked up', got === 'done', `${got} after ${Date.now() - t0} ms`);

// a second action starts while an outside stop() still waits for the first
kills = 0;
am.runAction('first', () => new Promise(() => {}));
await sleep(200);
const outside = am.stop();
const second = am.runAction('second', async () => { while (!bot.interrupt_code) await sleep(50); await sleep(5000); });
await Promise.all([outside, second]);
check('a new action is not killed for the old one', !kills, `kills ${kills}`);

// the model's command waits for a survival reflex instead of cancelling it
let reflexCut = null;
am.runAction('mode:night_shelter', async () => { await sleep(4000); reflexCut = bot.interrupt_code; });
await sleep(200);
let ran = false;
await am.runAction('action:goToCoordinates', async () => { ran = true; });
check('a command waits for a reflex', reflexCut === false && ran, `reflex cancelled: ${reflexCut}, command ran after it: ${ran}`);

// workstations are never broken, but a smelting bot can still take its own furnace back
cmd('execute at letgo run setblock ~2 ~ ~ furnace');
await sleep(1000);
const world = await import('../mindcraft/src/agent/library/world.js');
const f = world.getNearestBlock(bot, 'furnace', 16).position;
bot.output = '';
await skills.breakBlockAt(bot, f.x, f.y, f.z);
check('furnace is protected', bot.blockAt(f).name === 'furnace', bot.output.trim());
bot.output = '';
await skills.collectBlock(bot, 'furnace', 1);
check('furnace can still be picked up', bot.blockAt(f).name !== 'furnace', bot.output.trim());

bot.quit();
server.kill();
console.log(bad ? `${bad} FAILED` : 'all passed');
process.exit(bad ? 1 : 0);
