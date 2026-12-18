// Falls into lava with no armor, then runs the reflex. Usage: node tests/burn_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55984, dir = path.join(ROOT, 'testserver', 'burn');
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


const iron = () => { for (const [slot, piece] of [['head', 'helmet'], ['chest', 'chestplate'], ['legs', 'leggings'], ['feet', 'boots']]) cmd(`item replace entity leader armor.${slot} with iron_${piece}`); };
// falls into lava, the reflex from modes.js as it runs there
const fire = async () => { await survival.leaveLava(bot); await survival.leaveHot(bot); if (survival.isBurning(bot)) await survival.douse(bot); };
for (const [name, x, items, setup] of [['with a water bucket', 100, ['water_bucket'], []], ['with a pond near', 160, [], ['fill 165 -61 3 167 -61 5 water']], ['with nothing', 220, [], []]]) {
    await fresh(x, ...items); iron(); for (const c of setup) cmd(c);
    cmd(`fill ${x + 1} -62 -2 ${x + 4} -61 2 lava`); cmd('effect give leader instant_health 1 4'); await sleep(1500);
    const hp = bot.health; let died = false; bot.once('death', () => { died = true; });
    cmd(`tp leader ${x + 2}.5 -61 0.5`); await sleep(700);
    const t = Date.now(), tick = setInterval(() => { const p = bot.entity.position; console.log('  ', Date.now() - t, p.x.toFixed(2), p.y.toFixed(2), p.z.toFixed(2), 'hp', bot.health.toFixed(1), bot.blockAt(p)?.name, 'burning', survival.isBurning(bot), 'flags', bot.entity.metadata?.[0], 'held', bot.heldItem?.name); }, 400); setTimeout(() => clearInterval(tick), 7000); await fire(); const out = Date.now() - t;
    await sleep(6000);
    check(`lava ${name}`, name === 'with nothing' || (!died && !survival.isBurning(bot)), `out in ${(out / 1000).toFixed(1)} s, health ${hp.toFixed(0)} -> ${died ? 'died' : bot.health.toFixed(1)}, burning ${survival.isBurning(bot)}, water bucket ${count('water_bucket')}`);
    if (died) await sleep(3000);
}
console.log(bad ? `${bad} FAILED` : 'all passed');
bot.quit(); server.kill(); setTimeout(() => process.exit(0), 500);
