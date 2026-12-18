// A blaze rod lying 8 to 12 blocks off: the hunt froze the whole bot over it. And rods are not furnace fuel. Usage: node tests/rod_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55971, dir = path.join(ROOT, 'testserver', 'rod');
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


cmd('gamerule doMobSpawning false');
const nether = await import('../mindcraft/src/agent/library/nether.js');
const N = c => cmd(`execute in minecraft:the_nether run ${c}`);
await fresh(0, 'iron_sword', 'blaze_rod 5', 'oak_planks 4', 'raw_iron 2');
check('rods are not fuel', mc.getSmeltingFuel(bot)?.name === 'oak_planks', mc.getSmeltingFuel(bot)?.name);
cmd('gamemode creative leader'); N('tp leader 200.5 81 0.5'); await sleep(4000);
let worst = 0, tick = Date.now(); setInterval(() => { worst = Math.max(worst, Date.now() - tick); tick = Date.now(); }, 50);
for (const [name, x, sealed] of [['a rod 10 blocks away', 200, false], ['a rod 10 blocks away, sealed in obsidian', 260, true]]) {
    N(`tp leader ${x}.5 81 0.5`); await sleep(2500); N(`fill ${x - 8} 80 -8 ${x + 16} 80 8 nether_bricks`); N(`fill ${x - 8} 81 -8 ${x + 16} 86 8 air`); N(`tp leader ${x}.5 81 0.5`); cmd('gamemode survival leader'); await sleep(1200);
    if (sealed) { N(`fill ${x + 9} 80 -1 ${x + 11} 82 1 obsidian`); N(`setblock ${x + 10} 81 0 air`); }
    N(`summon item ${x + 10}.5 81.1 0.5 {Item:{id:"minecraft:blaze_rod",count:1},PickupDelay:10}`); await sleep(1500);
    const had = count('blaze_rod'); worst = 0; tick = Date.now(); bot.output = ''; const t = Date.now();
    await Promise.race([nether.huntBlazes(bot, 1).catch(e => { bot.output += 'THROWS ' + e.message; }), sleep(60000)]);
    check(name, worst < 1500 && Date.now() - t < 58000 && (sealed || count('blaze_rod') === had + 1), `${secs(t)}, longest freeze ${worst} ms, rods ${had} -> ${count('blaze_rod')} | ${bot.output.slice(-200)}`);
    cmd('gamemode creative leader'); N('kill @e[type=item]'); await sleep(800);
}
console.log(bad ? `${bad} failed` : 'all passed');
server.kill(); process.exit(bad ? 1 : 0);
