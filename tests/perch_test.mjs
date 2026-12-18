// A one-wide dirt bridge nine blocks above a lake: he must not dig it up for dirt, and must get down when only his own block is left.
// No model, throwaway server. Usage: node tests/perch_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55974, dir = path.join(ROOT, 'testserver', 'perch');
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false',
    'enforce-secure-profile=false', 'level-type=minecraft\\:flat', 'spawn-monsters=false', 'view-distance=6'].join('\n') + '\n');
const server = spawn(JAVA, ['-Xmx1G', '-jar', path.join(ROOT, 'server', 'server.jar'), 'nogui'], { cwd: dir });
let slog = '';
server.stdout.on('data', d => { slog += d; });
const cmd = c => server.stdin.write(c + '\n');
while (!slog.includes('Done (')) await sleep(300);

process.chdir(path.join(ROOT, 'mindcraft'));
const settings = await import('../mindcraft/src/agent/settings.js');
const conf = { host: '127.0.0.1', port: PORT, auth: 'offline', minecraft_version: '1.21.6', blocked_actions: [] };
if (settings.setSettings) settings.setSettings(conf); else Object.assign(settings.default, conf);
const mc = await import('../mindcraft/src/utils/mcdata.js');
const skills = await import('../mindcraft/src/agent/library/skills.js');
const { goHome } = await import('../mindcraft/src/agent/building/base.js');
const { Vec3 } = await import('../mindcraft/node_modules/vec3/index.js').then(m => m.default ? { Vec3: m.default.Vec3 || m.default } : m);
const bot = mc.initBot('percy');
bot.output = '';
bot.modes = { isOn: () => false, pause() {}, unpause() {} };
await new Promise(r => bot.once('spawn', r));
await bot.waitForChunksToLoad();

let bad = 0;
const check = (ok, name, more) => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} | ${more}`); };
const where = () => bot.entity.position.floored().toString();
// lake with its surface at -48, a stone shore on the east side as high as the bridge, and flat land level with the water behind it
async function setup(bridge) {
    bot.interrupt_code = true; // whatever the last trial left running
    bot.pathfinder.setGoal(null); bot.clearControlStates();
    await sleep(4000);
    for (const c of ['gamemode survival percy', 'time set 1000', 'clear percy', 'effect give percy instant_health 1 5', 'fill -16 -60 -16 16 -48 16 stone', 'fill -14 -59 -14 14 -48 14 water', 'fill -16 -47 -16 16 -47 16 air', 'fill -14 -40 -2 14 -40 2 air',
        'fill 15 -47 -3 22 -41 3 stone', 'fill 15 -40 -3 22 -40 3 dirt', 'fill 15 -60 -20 60 -48 20 stone', ...bridge, 'give percy oak_log 19', 'give percy stone_shovel', 'tp percy 0.5 -39 0.5']) cmd(c);
    await sleep(3000);
    bot.output = '';
    bot.interrupt_code = false;
}
const limit = (p, ms) => Promise.race([p.catch(e => String(e)), sleep(ms).then(() => 'time is up')]);

await setup(['fill -10 -40 0 14 -40 0 dirt']);
await limit(skills.collectBlock(bot, 'dirt', 7), 60000);
const gone = [];
for (let x = -10; x <= 14; x++) if (bot.blockAt(new Vec3(x, -40, 0))?.name !== 'dirt') gone.push(x);
check(!gone.length, 'collecting dirt leaves the bridge alone', `missing at x ${gone.join(',') || 'none'}; now at ${where()}; ${bot.output.trim().split('\n').at(-1)}`);

const walk = () => skills.goToPosition(bot, 50, -47, 0, 3), home = () => goHome(bot, new Vec3(50, -47, 0)), ONE = ['setblock 0 -40 0 dirt'];
const FLOOR = [...ONE, 'setblock 1 -40 0 oak_planks', 'setblock -1 -40 0 oak_planks', 'setblock 0 -40 1 oak_planks', 'setblock 0 -40 -1 oak_planks'];
for (const [name, go, left] of [['walking somewhere from a single block in the air', walk, ONE], ['going home from a single block in the air', home, ONE], ['walking somewhere from the floor of a shelter', walk, FLOOR], ['going home from the floor of a shelter', home, FLOOR]]) {
    await setup(['fill -10 -40 0 14 -40 0 air', ...left]);
    await limit(go(), 90000);
    const d = bot.entity.position.distanceTo(new Vec3(50, -47, 0));
    check(d < 25 && bot.health > 15, name, `${Math.round(d)} blocks short, health ${bot.health}, now at ${where()}`);
    bot.pathfinder.setGoal(null); bot.clearControlStates();
}
// walled in for the night he stays where he is
await setup(['fill -10 -40 0 14 -40 0 air', ...FLOOR, 'fill -1 -39 -1 1 -37 1 oak_planks', 'fill 0 -39 0 0 -38 0 air']);
const { leavePerch } = await import('../mindcraft/src/agent/survival.js');
check(!await leavePerch(bot) && bot.entity.position.y > -40, 'stays in a closed shelter', `now at ${where()}`);
bot.quit();
server.kill();
console.log(bad ? `${bad} not as expected` : 'all as expected');
process.exit(bad ? 1 : 0);
