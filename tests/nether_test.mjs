// Obsidian from a lava pool, then a portal to the nether and back. No model, throwaway server.
// Usage: node tests/nether_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55982, dir = path.join(ROOT, 'testserver', 'nether');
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

const nether = await import('../mindcraft/src/agent/library/nether.js');
const coach = await import('../mindcraft/src/agent/coach.js');
fs.rmSync('./bots/leader/coach.json', { force: true }); fs.mkdirSync('./bots/leader', { recursive: true });
const run = async (fn, ms = 90000) => { const t = Date.now(); bot.output = ''; const r = await Promise.race([fn().catch(e => { bot.output += 'THROWS ' + (e.stack || e.message); return false; }), sleep(ms).then(() => 'TIMEOUT')]); return [r, `${secs(t)} ${where()}`]; };

await fresh(0, 'bucket 1', 'diamond_pickaxe', 'cobblestone 40', 'cooked_beef 5'); cmd('fill 8 -61 -3 14 -61 3 lava'); cmd('fill -12 -61 -2 -9 -61 2 water'); await sleep(2500);
console.log('NEXT', coach.nextStep(bot).slice(0, 160));
let [r, d] = await run(() => nether.makeObsidian(bot)); check('turns a lava pool into obsidian', r === true, d);
check('and has the water back', count('water_bucket') === 1, `${count('water_bucket')} water, ${count('bucket')} empty`);
[r, d] = await run(() => skills.collectBlock(bot, 'obsidian', 10), 240000); check('mines 10 obsidian from it alive', count('obsidian') >= 10 && bot.health > 0, `${count('obsidian')} | ${d}`);
// the way it looks in caves: a crust of obsidian over deep lava, lava at its edges too
for (const [name, items] of [['with a water bucket', ['water_bucket']], ['without one', []]]) {
    cmd('execute in minecraft:overworld run tp leader -60.5 -60 0.5'); await sleep(2000);
    cmd('fill -56 -63 -4 -48 -61 4 lava'); cmd('fill -55 -61 -2 -51 -61 2 obsidian'); await fresh(-60, 'diamond_pickaxe', 'cobblestone 10', 'iron_chestplate', ...items); await sleep(1000);
    let lost = 0; const died = () => { lost++; }; bot.on('death', died);
    [r, d] = await run(() => skills.collectBlock(bot, 'obsidian', 10), 300000);
    bot.removeListener('death', died);
    check(`obsidian over deep lava ${name}`, !lost && (items.length ? count('obsidian') >= 8 && count('water_bucket') === 1 : true), `${count('obsidian')} mined, deaths ${lost}, hp ${bot.health}, water ${count('water_bucket')} | ${d}`);
}
for (const [name, x, setup] of [['on open ground', 60, []], ['inside a tunnel', 120, ['fill 105 -60 -15 135 -50 15 stone', 'fill 112 -60 0 128 -59 0 air']], ['among trees and bumps', 180, ['fill 170 -60 -6 190 -60 -4 dirt', 'setblock 182 -60 2 oak_log', 'setblock 178 -60 1 oak_log', 'setblock 181 -59 -2 oak_leaves[persistent=true]']]]) {
    cmd('execute in minecraft:overworld run tp leader ' + x + '.5 -60 0.5'); await sleep(2500); await fresh(x, 'obsidian 10', 'flint_and_steel', 'cobblestone 20', 'iron_pickaxe', 'iron_axe', 'diamond_pickaxe', 'iron_sword'); for (const c of setup) cmd(c); cmd(`tp leader ${x}.5 -60 0.5`); await sleep(1500);
    console.log('NEXT', coach.nextStep(bot).slice(0, 120));
    [r, d] = await run(() => nether.buildNetherPortal(bot), 120000); check(`portal ${name}`, r === true && coach.dimension(bot) === 'the_nether', d);
    console.log('NEXT', coach.nextStep(bot).slice(0, 120));
    [r, d] = await run(() => nether.usePortal(bot), 60000); check('and back', r === true && coach.dimension(bot) === 'overworld', d);
}
console.log(bad ? `${bad} FAILED` : 'all passed');
bot.quit(); server.kill(); setTimeout(() => process.exit(0), 500);
