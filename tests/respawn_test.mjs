// Died on fire, came back: the old body's burning mark must be gone. Usage: node tests/respawn_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55968, dir = path.join(ROOT, 'testserver', 'burn');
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


cmd('gamemode survival leader'); cmd('gamerule doMobSpawning false'); cmd('gamerule doImmediateRespawn true');
for (const how of ['lava', 'a zombie while burning']) {
    await fresh(0); if (how === 'lava') cmd('setblock 0 -60 0 lava'); else { cmd('setblock 0 -60 0 fire'); }
    let seen = false; for (let t = 0; t < 40 && !seen; t++) { await sleep(100); seen = survival.isBurning(bot); }
    const back = new Promise(r => bot.once('death', r)); cmd('setblock 0 -60 0 air'); if (how !== 'lava') cmd('damage leader 40 minecraft:generic'); await Promise.race([back, sleep(15000)]); if (bot.health > 0) cmd('kill leader');
    await sleep(3000);
    check(`not burning after dying by ${how}`, seen && !survival.isBurning(bot) && bot.health > 0, `burned before: ${seen}, flag now ${bot.entity.metadata[0]}`);
}
await fresh(0); cmd('setblock 0 -60 0 fire'); let again = false; for (let t = 0; t < 40 && !again; t++) { await sleep(100); again = survival.isBurning(bot); } check('and still notices a new fire', again, '');
console.log(bad ? `${bad} failed` : 'all passed'); server.kill(); process.exit(bad ? 1 : 0);
