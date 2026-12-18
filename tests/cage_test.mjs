// Blaze spawners are never broken, broken ones are forgotten, and a fortress is walked until its spawner is found. Usage: node tests/cage_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55988, dir = path.join(ROOT, 'testserver', 'cage');
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false',
    'enforce-secure-profile=false', 'level-type=minecraft\\:flat',  'level-seed=arena-a', 'difficulty=normal', 'spawn-monsters=true', 'spawn-animals=false', 'view-distance=6', 'spawn-protection=0'].join('\n') + '\n');
const server = spawn(JAVA, ['-Xmx700M', '-jar', path.join(ROOT, 'server', 'server.jar'), 'nogui'], { cwd: dir });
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

const world = await import('../mindcraft/src/agent/library/world.js');
cmd('time set 18000'); cmd('gamerule doMobSpawning false'); cmd('gamerule doImmediateRespawn true');
const iron = () => { for (const [slot, piece] of [['head', 'helmet'], ['chest', 'chestplate'], ['legs', 'leggings'], ['feet', 'boots']]) cmd(`item replace entity leader armor.${slot} with iron_${piece}`); };
const nether = await import('../mindcraft/src/agent/library/nether.js');

const coach = await import('../mindcraft/src/agent/coach.js');
fs.rmSync('./bots/leader/coach.json', { force: true });
const N = c => cmd(`execute in minecraft:the_nether run ${c}`), book = () => coach.recall(bot, 'fortress') ?? [];
const hall = async (x, z, len) => { // a corridor of bricks with its own air, in pieces the server will fill
    for (let a = x; a < x + len; a += 40) { N(`forceload add ${a} ${z - 4} ${Math.min(a + 40, x + len)} ${z + 4}`); await sleep(2500); N(`fill ${a} 79 ${z - 3} ${Math.min(a + 39, x + len)} 88 ${z + 3} air`); N(`fill ${a} 80 ${z - 2} ${Math.min(a + 39, x + len)} 80 ${z + 2} nether_bricks`); }
    await sleep(1500);
};
const kit = async () => { cmd('clear leader'); for (const i of ['iron_pickaxe', 'iron_sword', 'cobblestone 64', 'cooked_beef 12']) cmd(`give leader ${i}`); iron(); await sleep(1500); bot.output = ''; };
const CAGE = 'spawner{SpawnData:{entity:{id:"minecraft:zombie"}},SpawnCount:0s} replace'; // no mobs: only the way there is tested
bot.interrupt_code = false;

// 1. overworld spawner: the coach says it is fine, and it breaks
cmd('gamemode survival leader'); await kit(); cmd(`setblock 5 -60 0 ${CAGE}`); await sleep(1500);
const said = coach.coachContext(bot); await skills.collectBlock(bot, 'spawner', 1); await sleep(800);
check('overworld spawner can be broken', /fine to break/.test(said) && !bot.findBlock({ matching: bot.registry.blocksByName.spawner.id, maxDistance: 16 }), bot.output);

// 2. nether spawner: no way of digging it works, and the path does not go through it
await hall(0, 0, 170); await hall(0, 300, 110);
N(`setblock 150 81 0 ${CAGE}`); N(`setblock 10 81 0 ${CAGE}`);
N('tp leader 4.5 81 0.5'); await sleep(5000); bot.output = '';
const cage = () => bot.blockAt(bot.entity.position.clone().set(10, 81, 0))?.name;
await skills.collectBlock(bot, 'spawner', 1).catch(e => { bot.output += e.message; }); await skills.breakBlockAt(bot, 10, 81, 0).catch(e => { bot.output += e.message; }); await bot.dig(bot.blockAt(bot.entity.position.clone().set(10, 81, 0))).catch(() => {});
await sleep(800); check('nether spawner stays', cage() === 'spawner', bot.output);

// 3. the one it knows is broken by somebody else: forgotten; then it walks to the other one, out of sight at first
coach.lookAround(bot); const knew = JSON.stringify(book()); N('setblock 10 81 0 air'); await sleep(1000); coach.lookAround(bot);
check('broken spawner is forgotten', /"x":10,"y":81/.test(knew) && !book().some(f => f.spawner), JSON.stringify(book()));
check('coach sends it through the fortress', /!findFortress walks through/.test(coach.coachContext(bot)), coach.coachContext(bot));
bot.output = ''; let t = Date.now(); await Promise.race([nether.findFortress(bot), sleep(150000)]);
check('walks to the hidden spawner', book().some(f => f.spawner?.x === 150) && bot.entity.position.x > 125, `${secs(t)} ${where()}`);
check('coach now says hunt', /at the fortress: !huntBlazes/.test(coach.coachContext(bot)), coach.coachContext(bot));

// 4. a fortress with no spawner at all is walked once, then left for good
N('tp leader 4.5 81 300.5'); await sleep(6000); coach.remember(bot, 'fortress', []); coach.lookAround(bot); bot.output = ''; t = Date.now();
const gaveUp = async () => { while (!book().some(f => f.empty)) await sleep(200); };
const run = nether.findFortress(bot); await Promise.race([gaveUp(), sleep(120000)]);
check('empty fortress is written off', book().some(f => f.empty) && !coach.nearestFortress(bot), `${secs(t)} ${JSON.stringify(book()).slice(0, 300)} ${where()}`);
bot.interrupt_code = true; bot.pathfinder.setGoal(null); await Promise.race([run, sleep(8000)]);
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
bot.quit(); server.kill(); setTimeout(() => process.exit(0), 500);
