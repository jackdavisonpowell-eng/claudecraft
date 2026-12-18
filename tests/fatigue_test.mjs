// Effects end when the bot dies. Usage: node tests/fatigue_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55995, dir = path.join(ROOT, 'testserver', 'fatigue');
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


cmd('gamerule doImmediateRespawn true'); cmd('gamerule keepInventory true'); cmd('gamerule doMobSpawning false');
const chop = async (name, most) => {
    cmd('setblock 22 -60 0 air'); cmd('setblock 22 -60 0 oak_log'); await sleep(900); const p = bot.entity.position.clone().set(22, -60, 0), t = Date.now(); let err = '';
    await Promise.race([bot.dig(bot.blockAt(p), true).catch(e => { err = e.message; }), sleep(25000)]); try { bot.stopDigging(); } catch { /* done */ } await sleep(400);
    const gone = bot.blockAt(p).name === 'air'; check(name, most ? gone && Date.now() - t < most : /mining fatigue/.test(err), `${gone ? 'chopped' : 'NOT chopped'} in ${secs(t)} ${err} | effects ${Object.keys(bot.entity.effects).length}`);
};
await fresh(20); await chop('a log by hand', 6000);
cmd('effect give leader mining_fatigue 300 2'); await sleep(800); await chop('with mining fatigue it says why', 0);
cmd('kill leader'); await sleep(3000); cmd('tp leader 20.5 -60 0.5'); await sleep(1500); await chop('after dying it chops again', 6000);
cmd('effect give leader mining_fatigue 3 2'); await sleep(6500); await chop('after the effect ran out', 6000);
console.log(bad ? `${bad} failed` : 'all passed');
bot.quit(); server.kill(); setTimeout(() => process.exit(bad ? 1 : 0), 500);
