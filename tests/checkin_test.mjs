// A long walk pauses in time to think, says so, and the same command goes on from there. Usage: node tests/checkin_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55982, dir = path.join(ROOT, 'testserver', 'checkin');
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

process.env.CHECKIN_MS = '5000';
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

// a hill to dig through, bare hands, like solo_15 in the netherrack
cmd('gamemode survival letgo'); cmd('tp letgo 0.5 -60 0.5'); await sleep(1500);
const walk = () => am.runAction('action:goToCoordinates', () => skills.goToPosition(bot, 70, -60, 0, 2));
let calls = 0, r, pauses = 0, at = [];
do { calls++; r = await walk(); at.push(Math.round(bot.entity.position.x)); if (/Not finished: paused/.test(r.message)) pauses++; } while (calls < 12 && Math.hypot(bot.entity.position.x - 70, bot.entity.position.z) > 3);
check('a long walk pauses and goes on', pauses >= 1 && Math.hypot(bot.entity.position.x - 70, bot.entity.position.z) <= 3, `${calls} calls, ${pauses} pauses, x after each ${at.join(', ')}`);
check('the last call says it arrived', /reached/.test(r.message) && !/paused/.test(r.message), r.message.trim().replace(/\n/g, ' / ').slice(-120));
cmd('tp letgo 0.5 -60 0.5'); await sleep(1500);
r = await walk(); check('the model is told', r.timedout && r.success && /Not finished: paused after 5 seconds, \d+ blocks/.test(r.message), r.message.trim().replace(/\n/g, ' / ').slice(-230));
check('nothing stays cancelled', !bot.interrupt_code && !bot.pathfinder.goal && !am.executing, `interrupt ${bot.interrupt_code}`);
cmd('tp letgo 0.5 -60 0.5'); await sleep(1500);
r = await am.runAction('action:moveAway', () => skills.moveAway(bot, 60)); check('one that throws when cut pauses too', r.success && /paused/.test(r.message), String(r.message).trim().replace(/\n/g, ' / ').slice(-160));
let t = Date.now(); r = await am.runAction('action:huntBlazes', () => sleep(7000)); check('a fight is not paused', Date.now() - t > 6800 && !/paused/.test(r.message), `${Date.now() - t} ms`);
const long = walk(); await sleep(2000); am.cutBy = 'mode:self_defense'; await am.stop(); r = await long; check('a reflex that cuts in is not a pause', !/paused/.test(r.message) && r.interrupted, `interrupted ${r.interrupted}`);
console.log(bad ? `${bad} failed` : 'all passed');
bot.quit(); server.kill(); setTimeout(() => process.exit(bad ? 1 : 0), 500);
