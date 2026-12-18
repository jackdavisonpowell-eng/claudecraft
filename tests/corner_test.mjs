// The first step is a diagonal jump up past a corner: the bot stood there and planned the same step for ever. Usage: node tests/corner_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55970, dir = path.join(ROOT, 'testserver', 'corner');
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
const { createRequire } = await import('module'); const req = createRequire(new URL('../mindcraft/src/agent/library/nether.js', import.meta.url)); const pf = req('mineflayer-pathfinder'), { Vec3 } = req('vec3');
bot.setMaxListeners(50);
// block for block where solo_3 stood for 17 minutes on 2026-12-12 (its lava is rock here: freshly placed lava flows and pushes the bot loose)
const NAMES = ["basalt", "blackstone", "cobbled_deepslate", "cobblestone", "dirt", "blackstone", "blackstone", "nether_bricks", "nether_gold_ore", "nether_portal", "netherrack", "obsidian"], SPOT = '-5,-2,-4,1 -4,-2,-4,0 -3,-2,-4,0 -2,-2,-4,0 -1,-2,-4,0 0,-2,-4,0 1,-2,-4,7 2,-2,-4,7 3,-2,-4,7 -5,-2,-3,7 -4,-2,-3,7 -3,-2,-3,7 -2,-2,-3,7 -1,-2,-3,7 0,-2,-3,7 1,-2,-3,7 2,-2,-3,7 3,-2,-3,7 -5,-2,-2,7 -4,-2,-2,7 -3,-2,-2,7 -2,-2,-2,7 -1,-2,-2,7 0,-2,-2,7 1,-2,-2,7 2,-2,-2,7 3,-2,-2,7 -5,-2,-1,7 -4,-2,-1,7 -3,-2,-1,7 -2,-2,-1,7 -1,-2,-1,7 0,-2,-1,7 1,-2,-1,7 2,-2,-1,7 3,-2,-1,7 -5,-2,0,7 -4,-2,0,7 -3,-2,0,7 -2,-2,0,7 -1,-2,0,7 0,-2,0,7 2,-2,0,7 3,-2,0,7 -5,-2,1,7 -4,-2,1,7 -3,-2,1,7 -2,-2,1,7 -1,-2,1,7 0,-2,1,7 1,-2,1,7 2,-2,1,7 3,-2,1,7 -5,-2,2,1 -4,-2,2,1 -3,-2,2,1 -2,-2,2,1 -1,-2,2,0 0,-2,2,0 1,-2,2,7 2,-2,2,7 3,-2,2,7 -5,-2,3,1 -4,-2,3,0 -3,-2,3,0 -2,-2,3,0 -1,-2,3,0 0,-2,3,0 1,-2,3,7 2,-2,3,7 3,-2,3,7 -5,-2,4,1 -4,-2,4,0 -3,-2,4,0 -2,-2,4,0 -1,-2,4,0 0,-2,4,0 1,-2,4,7 2,-2,4,7 3,-2,4,7 -5,-2,5,1 -4,-2,5,0 -3,-2,5,0 -2,-2,5,0 -1,-2,5,0 0,-2,5,0 1,-2,5,7 2,-2,5,7 3,-2,5,7 -5,-1,-4,1 -4,-1,-4,1 -3,-1,-4,1 -2,-1,-4,1 -1,-1,-4,1 0,-1,-4,1 1,-1,-4,7 2,-1,-4,7 3,-1,-4,7 -5,-1,-3,7 -4,-1,-3,7 -3,-1,-3,7 -2,-1,-3,7 -1,-1,-3,7 0,-1,-3,7 1,-1,-3,7 2,-1,-3,7 3,-1,-3,7 -5,-1,-2,7 -4,-1,-2,7 -3,-1,-2,7 -2,-1,-2,7 -1,-1,-2,7 0,-1,-2,7 1,-1,-2,7 2,-1,-2,7 3,-1,-2,7 -5,-1,-1,7 -4,-1,-1,7 -3,-1,-1,7 -2,-1,-1,7 -1,-1,-1,11 0,-1,-1,11 1,-1,-1,11 2,-1,-1,11 3,-1,-1,7 -5,-1,0,7 -4,-1,0,7 -3,-1,0,7 -2,-1,0,7 -1,-1,0,7 0,-1,0,7 1,-1,0,2 2,-1,0,7 3,-1,0,7 -5,-1,1,7 -4,-1,1,7 -3,-1,1,7 -2,-1,1,7 -1,-1,1,7 0,-1,1,7 1,-1,1,7 2,-1,1,7 3,-1,1,7 -5,-1,2,1 -4,-1,2,1 -3,-1,2,1 -2,-1,2,1 -1,-1,2,1 0,-1,2,1 1,-1,2,7 2,-1,2,7 3,-1,2,7 -5,-1,3,1 -4,-1,3,1 -3,-1,3,1 -2,-1,3,1 -1,-1,3,0 0,-1,3,0 1,-1,3,7 2,-1,3,7 3,-1,3,7 -5,-1,4,1 -4,-1,4,1 -3,-1,4,1 -2,-1,4,0 -1,-1,4,0 0,-1,4,0 1,-1,4,7 2,-1,4,7 3,-1,4,7 -5,-1,5,1 -4,-1,5,1 -3,-1,5,1 -2,-1,5,0 -1,-1,5,0 0,-1,5,0 1,-1,5,7 2,-1,5,7 3,-1,5,7 -5,0,-4,6 -4,0,-4,1 -3,0,-4,1 -2,0,-4,1 -1,0,-4,1 0,0,-4,1 1,0,-4,7 -5,0,-3,7 -4,0,-3,7 -3,0,-3,7 -2,0,-3,7 -1,0,-3,7 0,0,-3,7 1,0,-3,7 -5,0,-1,3 -1,0,-1,11 0,0,-1,9 1,0,-1,9 2,0,-1,11 -1,0,0,4 -5,0,1,7 -4,0,1,7 -3,0,1,7 -2,0,1,7 -1,0,1,7 0,0,1,7 1,0,1,7 -5,0,2,5 -4,0,2,1 -3,0,2,1 -2,0,2,1 -1,0,2,1 0,0,2,1 1,0,2,7 -5,0,3,5 -4,0,3,1 -3,0,3,1 -2,0,3,1 -1,0,3,0 0,0,3,0 1,0,3,7 -5,0,4,5 -4,0,4,1 -3,0,4,1 -2,0,4,0 -1,0,4,0 0,0,4,0 1,0,4,7 -5,0,5,6 -4,0,5,1 -3,0,5,1 -2,0,5,0 -1,0,5,0 0,0,5,0 1,0,5,7 -4,1,-4,1 -3,1,-4,1 -2,1,-4,1 -1,1,-4,5 0,1,-4,5 1,1,-4,1 -3,1,-3,1 -2,1,-3,1 -1,1,-3,1 0,1,-3,5 1,1,-3,5 -5,1,-1,3 -1,1,-1,11 0,1,-1,9 1,1,-1,9 2,1,-1,11 -4,1,1,1 -3,1,1,5 -2,1,1,1 0,1,1,1 1,1,1,1 -4,1,2,1 -3,1,2,1 -2,1,2,1 -1,1,2,1 0,1,2,1 1,1,2,0 -4,1,3,1 -3,1,3,1 -2,1,3,1 -1,1,3,0 0,1,3,0 1,1,3,0 -4,1,4,1 -3,1,4,5 -2,1,4,0 -1,1,4,0 0,1,4,0 1,1,4,0 -4,1,5,1 -3,1,5,5 -2,1,5,5 -1,1,5,0 0,1,5,0 1,1,5,0 -4,2,-4,0 -3,2,-4,0 -2,2,-4,0 -3,2,-3,0 -2,2,-3,0 -1,2,-3,0 -5,2,-1,3 -1,2,-1,11 0,2,-1,9 1,2,-1,9 2,2,-1,11 0,2,1,0 1,2,1,0 -2,2,2,0 -1,2,2,0 0,2,2,0 1,2,2,0 -1,2,3,0 0,2,3,0 1,2,3,0 0,2,4,0 -4,2,5,0 1,2,5,1 -4,3,-4,0 -3,3,-4,0 -2,3,-4,0 2,3,-4,0 3,3,-4,1 -2,3,-3,0 2,3,-3,1 3,3,-3,0 -3,3,-2,0 -2,3,-2,0 3,3,-2,10 -1,3,-1,11 0,3,-1,11 1,3,-1,11 2,3,-1,11 3,3,-1,10 3,3,0,1 -1,3,1,0 0,3,1,0 1,3,1,0 3,3,1,1 -1,3,2,0 1,3,2,0 3,3,2,1 -1,3,3,0 0,3,3,0 1,3,3,0 2,3,3,1 3,3,3,1 2,3,4,1 3,3,4,1 -4,3,5,0 1,3,5,1 2,3,5,1 3,3,5,1 2,4,-4,1 3,4,-4,1 2,4,-3,1 3,4,-3,0 3,4,-2,8 3,4,-1,8 3,4,0,1 3,4,1,1 3,4,2,1 2,4,3,1 3,4,3,1 1,4,4,0 2,4,4,1 3,4,4,1 -4,4,5,0 1,4,5,1 2,4,5,0 3,4,5,1';
for (let round = 0; round < 3; round++) {
    const x = 300 + 60 * round, y0 = -54; await fresh(x - 20, 'diamond_pickaxe', 'cobblestone 20'); cmd('gamemode creative leader'); cmd(`tp leader ${x}.5 ${y0 + 8} 0.5`); await sleep(2500);
    cmd(`fill ${x - 30} ${y0 - 2} 2 ${x + 3} ${y0 + 6} 35 blackstone`); cmd(`fill ${x - 5} ${y0 - 2} -4 ${x + 3} ${y0 + 6} 5 air`);
    for (const b of SPOT.split(' ')) { const [a, b1, c, n] = b.split(',').map(Number); cmd(`setblock ${x + a} ${y0 + b1} ${c} ${NAMES[n] === 'nether_portal' ? 'nether_portal[axis=x]' : NAMES[n]}`); }
    cmd(`tp leader ${x}.5 ${y0} 0.5`); cmd('gamemode survival leader'); await sleep(2500);
    let resets = 0; const on = () => resets++; bot.on('path_reset', on); bot.output = ''; const t = Date.now();
    await Promise.race([skills.goToGoal(bot, new pf.goals.GoalBlock(x - 1, y0 + 1, 1)).catch(e => { bot.output += 'THROWS ' + e.message; }), sleep(25000)]);
    const d = bot.entity.position.distanceTo(new Vec3(x - 0.5, y0 + 1, 1.5)); bot.pathfinder.setGoal(null); bot.off('path_reset', on);
    check('makes the step solo_3 was stuck on', d < 1, `${secs(t)}, ${d.toFixed(1)} short, ${resets} routes dropped, hp ${bot.health.toFixed(0)} | ${bot.output}`);
}
console.log(bad ? `${bad} failed` : 'all passed');
server.kill(); process.exit(bad ? 1 : 0);
