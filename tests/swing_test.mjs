// Does every sword swing do full damage? Measured on the server. Usage: node tests/swing_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55991, dir = path.join(ROOT, 'testserver', 'swing');
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false',
    'enforce-secure-profile=false', 'level-type=minecraft\\:flat', 'difficulty=normal', 'spawn-monsters=true', 'spawn-animals=false', 'view-distance=4', 'spawn-protection=0'].join('\n') + '\n');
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

const go = async (x, y, z, d = 2, ms = 40000) => { const t = Date.now(); bot.output = ''; await Promise.race([skills.goToPosition(bot, x, y, z, d).catch(e => { bot.output += 'THROWS ' + e.message; }), sleep(ms)]); bot.pathfinder.setGoal(null); return secs(t); };
const where = () => `at ${bot.entity.position.x.toFixed(1)}, ${bot.entity.position.y.toFixed(1)}, ${bot.entity.position.z.toFixed(1)} | ${bot.output}`;
let took;

// The server's own count of the damage: a full hit with an iron sword is 6, one swung too early as little as 1.2
let hits = 0; const strike = bot.attack; bot.attack = (...a) => { hits++; return strike(...a); };
cmd('gamerule doMobSpawning false'); cmd('gamerule mobGriefing false');
const hp = async tag => { const n = slog.length; cmd(`data get entity @e[tag=${tag},limit=1] Health`); for (let t = 0; t < 20; t++) { await sleep(50); const m = slog.slice(n).match(/entity data: ([\d.]+)f/); if (m) return Number(m[1]); } return null; };
const dummy = (tag, x, z) => cmd(`summon cow ${x} -60 ${z} {NoAI:1b,Tags:["${tag}"],attributes:[{id:"minecraft:max_health",base:1000},{id:"minecraft:knockback_resistance",base:1}],Health:1000f}`);
const measure = async (name, most, act) => {
    await fresh(200, 'iron_sword', 'cobblestone 10'); cmd('kill @e[type=cow]'); await sleep(500); dummy('one', 202, 0.5); dummy('two', 202, 2); await sleep(900);
    await bot.equip(bot.inventory.items().find(i => i.name === 'iron_sword'), 'hand'); await sleep(800); hits = 0;
    const one = bot.entities && Object.values(bot.entities).filter(e => e.name === 'cow').sort((a, b) => a.position.z - b.position.z);
    const t = Date.now(); await act(one); await sleep(400); bot.pvp.stop(); const s = (Date.now() - t) / 1000, dealt = 2000 - await hp('one') - await hp('two');
    check(name, dealt / hits > most, `${hits} swings in ${s.toFixed(0)} s, ${dealt.toFixed(0)} damage: ${(dealt / hits).toFixed(1)} of 6 per swing, ${(dealt / s).toFixed(1)} per second`);
};
await measure('one mob', 5.5, async ([a]) => { bot.pvp.attack(a); await sleep(12000); });
await measure('switching between two mobs', 5.5, async ([a, b]) => { for (let i = 0; i < 12; i++) { bot.pvp.forceStop(); bot.pvp.attack(i % 2 ? a : b); await sleep(1000); } });
await measure('taking the sword in hand first', 5, async ([a]) => { for (let i = 0; i < 6; i++) { bot.pvp.forceStop(); await bot.equip(bot.inventory.items().find(i => i.name === 'cobblestone'), 'hand'); await sleep(300); await bot.equip(bot.inventory.items().find(i => i.name === 'iron_sword'), 'hand'); bot.pvp.attack(a); await sleep(1500); } });
console.log(bad ? `${bad} failed` : 'all passed');
bot.quit(); server.kill(); setTimeout(() => process.exit(0), 500);
