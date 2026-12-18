// Getting around in water, and tools with a stale window open. No model, throwaway server.
// Usage: node tests/water_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55980, dir = path.join(ROOT, 'testserver', 'water');
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false',
    'enforce-secure-profile=false', 'level-type=minecraft\\:flat', 'spawn-monsters=false', 'spawn-animals=false', 'view-distance=4', 'spawn-protection=0'].join('\n') + '\n');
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

// a 2-high tunnel with a stream running against the bot at foot level
await fresh(0, 'iron_pickaxe', 'cobblestone 30'); cmd('fill -3 -61 -3 20 -55 3 stone'); cmd('fill -1 -60 0 12 -59 0 air'); cmd('setblock 12 -60 0 water'); cmd('tp leader 3.5 -60 0.5'); await sleep(4000);
took = await go(11, -60, 0, 1); check('walks up a stream in a tunnel', bot.entity.position.x > 9.5, `${took} ${where()}`);

// floating in a pond: out to the bank, up to a ledge, down to the bottom
const pond = async () => { await fresh(60, 'iron_pickaxe', 'cobblestone 30'); cmd('fill 50 -60 -10 80 -51 10 stone'); cmd('fill 55 -59 -6 70 -52 6 water'); cmd('fill 50 -51 -10 80 -45 10 air'); cmd('tp leader 62.5 -52.4 0.5'); await sleep(1500); };
await pond(); took = await go(76, -50, 0); check('swims to the bank', bot.entity.position.x > 72, `${took} ${where()}`);
await pond(); cmd('fill 74 -50 -3 80 -47 3 stone'); await sleep(500); took = await go(77, -46, 0); check('swims out and up a hill', bot.entity.position.y > -48 && bot.entity.position.x > 72, `${took} ${where()}`);
// a flooded hole two high, the only way on one step up beside it: the roof over the water is in the way of that step
await fresh(90, 'iron_pickaxe', 'cobblestone 30'); cmd('fill 84 -61 -6 102 -52 6 stone'); cmd('fill 90 -60 0 90 -59 0 air'); cmd('fill 91 -59 0 91 -57 0 air'); cmd('fill 91 -57 0 100 -56 0 air'); cmd('setblock 90 -59 0 water'); cmd('tp leader 90.5 -60 0.5'); await sleep(3000);
took = await go(98, -57, 0, 1); check('gets out of a flooded hole with a low roof', bot.entity.position.x > 95, `${took} ${where()}`);
// diving down to something is not supported: the path finder never goes under water (sunken chests get marked unreachable)

// solo_3's tunnel: two high, flooded at foot level, going diagonally, current against it
await fresh(120, 'iron_pickaxe', 'cobblestone 30'); cmd('fill 110 -61 -12 130 -52 12 stone');
const steps = [[6, 0], [5, 0], [4, 0], [3, 0], [3, 1], [2, 1], [1, 1], [1, 2], [0, 2], [0, 3], [-1, 3], [-1, 4], [-2, 4], [-2, 5]];
for (const [x, z] of steps) cmd(`fill ${120 + x} -60 ${z} ${120 + x} -59 ${z} air`);
cmd('setblock 118 -60 5 water'); cmd('tp leader 124.5 -60 0.5'); await sleep(4000);
took = await go(118, -60, 5, 1); check('follows a flooded diagonal tunnel', bot.entity.position.x < 120 && bot.entity.position.z > 3.5, `${took} ${where()}`);
cmd('tp leader 118.5 -60 5.5'); await sleep(1500);
took = await go(125, -60, 0, 1); check('and back', bot.entity.position.x > 123, `${took} ${where()}`);

// lava: in the middle of a pool two deep, water six blocks from the bank
const world = await import('../mindcraft/src/agent/library/world.js');
for (const [name, x, z, armor] of [['one step from the bank', 160, 1, false], ['two blocks from the bank, iron armor', 160, 0, true]]) {
    await fresh(150); cmd('fill 155 -61 -8 180 -55 8 air'); cmd('fill 155 -63 -8 180 -61 8 stone'); cmd(`fill 158 -62 ${armor ? -2 : -1} 162 -61 ${armor ? 2 : 1} lava`); cmd('setblock 168 -61 0 water');
    if (armor) for (const [slot, piece] of [['head', 'helmet'], ['chest', 'chestplate'], ['legs', 'leggings'], ['feet', 'boots']]) cmd(`item replace entity leader armor.${slot} with iron_${piece}`);
    cmd('effect give leader instant_health 1 4'); await sleep(1500); let died = false; bot.once('death', () => { died = true; });
    cmd(`tp leader ${x}.5 -61 ${z}.5`); await sleep(500); const t1 = Date.now(); let out = 0;
    while (Date.now() - t1 < 12000 && !died) { // the reflex, as modes.js runs it
        if (bot.entity.isInLava) { if (survival.leaveLava) await survival.leaveLava(bot); }
        else if (!out) out = Date.now() - t1;
        const w = world.getNearestBlock(bot, 'water', 20);
        if (w && !bot.entity.isInWater) await Promise.race([skills.goToPosition(bot, w.position.x, w.position.y, w.position.z, 0.2).catch(() => {}), sleep(5000)]);
        await sleep(100);
    }
    check(`gets out of lava ${name}`, !died && !bot.entity.isInLava, `out after ${out} ms, health ${bot.health.toFixed(1)}, died ${died}`);
    await sleep(2500);
}

cmd('gamerule doMobSpawning false'); cmd('kill @e[type=!player]'); // a wild pig counts as a find too, and ended the walk early
// a start with nothing in sight: walk until a tree shows up, around a wall on the way
await fresh(200); cmd('fill 225 -60 -14 226 -54 14 bedrock'); cmd('forceload add 290 0 330 0'); await sleep(1500); cmd('fill 320 -60 0 320 -56 0 oak_log'); await sleep(1500);
bot.output = ''; const t0 = Date.now(); await skills.travel(bot, 'east', 300);
check('travels until it sees a tree', /Found oak_log/.test(bot.output) && bot.entity.position.x > 250, `${Math.round((Date.now() - t0) / 1000)} s ${where()} | ${bot.output.trim().split('\n').slice(-2).join(' / ')}`);

// a furnace window left open made every equip fail
await fresh(400, 'iron_pickaxe', 'stone_axe', 'cobblestone 30', 'dirt 5', 'bread 3', 'oak_log 3', 'stick 2', 'coal 4', 'raw_iron 3', 'torch 3', 'iron_sword', 'diamond 1'); cmd('setblock 402 -60 0 furnace'); await sleep(2500);
const Vec3 = (await import('../mindcraft/node_modules/vec3/index.js')).default;
const oven = bot.blockAt(new Vec3(402, -60, 0));
await bot.openFurnace(oven); await sleep(300);
let e1 = ''; for (const n of ['diamond', 'iron_sword', 'torch', 'iron_pickaxe']) try { await bot.equip(bot.inventory.items().find(i => i.name === n), 'hand'); await sleep(200); if (bot.heldItem?.name !== n) e1 += `${n} not in hand; `; } catch (e) { e1 += `${n}: ${e.message}; `; }
check('equips with a stale window open', !e1, e1 || 'ok');
bot.quit();
server.kill();
console.log(bad ? `${bad} FAILED` : 'all passed');
process.exit(0);
