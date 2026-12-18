// Chests the bots left behind: deep in the rock, in a minecart, with a full bag, or given up after being interrupted. Usage: node tests/loot_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55989, dir = path.join(ROOT, 'testserver', 'loot');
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
fs.rmSync('bots/leader/chests.json', { force: true }); // chests opened in an earlier run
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


cmd('gamemode survival leader'); cmd('gamerule doMobSpawning false'); cmd('forceload add -16 -16 160 32');
const LOOT = [['golden_apple', 2], ['iron_ingot', 7], ['iron_leggings', 1], ['bread', 5], ['wheat_seeds', 9]];
const fill = (x, y, z) => { LOOT.forEach(([n, c], i) => cmd(`item replace block ${x} ${y} ${z} container.${i * 3} with ${n} ${c}`)); };
const got = () => LOOT.slice(0, 4).map(([n]) => `${count(n)} ${n}`).join(', '), all = () => LOOT.slice(0, 3).every(([n, c]) => count(n) >= c);
const go = async (x, y, z, max = 60000) => { bot.output = ''; const t = Date.now(); await Promise.race([skills.lootChest(bot, bot.entity.position.clone().set(x, y, z)).catch(e => { bot.output += e.message; }), sleep(max)]); bot.pathfinder.setGoal(null); await sleep(600); return secs(t); };
const room = (x, y, z) => { cmd(`fill ${x - 4} ${y - 1} ${z - 4} ${x + 4} ${y + 4} ${z + 4} cobblestone`); cmd(`fill ${x - 3} ${y} ${z - 3} ${x + 3} ${y + 3} ${z + 3} air`); cmd(`setblock ${x} ${y} ${z} chest`); fill(x, y, z); };
const at = async (x, y, z, ...items) => { await fresh(x); cmd('gamemode survival leader'); cmd(`tp leader ${x}.5 ${y} ${z}.5`); for (const i of items) cmd(`give leader ${i}`); await sleep(1800); };

// a block of rock 40 x 40 x 30 with a closed dungeon room in it
for (let y = -60; y < -30; y += 5) cmd(`fill 0 ${y} -20 39 ${y + 4} 19 deepslate`);
await sleep(1500);
room(20, -50, 0); // floor at -50, ceiling at -46
cmd('fill 18 -38 -2 22 -36 2 air'); // a cave above it
await at(20, -38, 0, 'stone_pickaxe', 'cobblestone 20');
let t = await go(20, -50, 0); check('dungeon chest, 12 down through rock', all(), `${got()} in ${t} ${bot.output}`);
room(20, -50, 0); cmd('fill 30 -50 -2 33 -48 2 air'); await at(31, -50, 0, 'stone_pickaxe', 'cobblestone 20');
t = await go(20, -50, 0); check('dungeon chest, 11 sideways through rock', all(), `${got()} in ${t} ${bot.output}`);

const junk = ['white_wool', 'wheat', 'string', 'gunpowder', 'leather', 'feather', 'brown_wool', 'egg', 'paper', 'sugar', 'bone_meal', 'kelp', 'cocoa_beans', 'cactus', 'redstone', 'lapis_lazuli', 'clay', 'brick', 'book', 'rail', 'ladder', 'glass', 'amethyst_shard', 'slime_ball', 'honeycomb', 'copper_ingot', 'raw_copper', 'moss_block', 'mud', 'dripstone_block'];
const X = 60; cmd(`setblock ${X} -60 0 chest`); fill(X, -60, 0);
await at(X + 3, -60, 0, 'iron_pickaxe', 'iron_sword', 'cooked_beef 6', 'oak_log 8', 'cobblestone 40', 'stick 9', ...junk.map(j => `${j} 3`)); await sleep(500);
const full = bot.inventory.emptySlotCount(); t = await go(X, -60, 0);
check('full bag: takes the good loot', all() && count('iron_pickaxe') && count('iron_sword') && count('oak_log') && count('cooked_beef') && count('cobblestone'), `${full} free slots before, ${got()}, kept ${count('iron_pickaxe')} pickaxe ${count('oak_log')} logs ${bot.output}`);

const C = 80; cmd(`setblock ${C} -60 0 rail`); cmd(`summon chest_minecart ${C}.5 -60 0.5 {Items:[{Slot:0b,id:"golden_apple",count:2},{Slot:1b,id:"iron_ingot",count:7},{Slot:2b,id:"iron_leggings",count:1}]}`);
await at(C + 8, -60, 0, 'stone_pickaxe'); const seen = survival.unopenedChests(bot, 16).filter(p => p.x === C);
if (seen[0]) await go(seen[0].x, seen[0].y, seen[0].z); check('chest in a minecart', all(), `${seen.length} seen, ${got()} ${bot.output}`);

// the reflex itself: cut off three times by something else, then left in peace
const I = 110; cmd(`setblock ${I} -60 0 chest`); fill(I, -60, 0); await at(I + 13, -60, 0, 'stone_pickaxe'); cmd('time set day'); cmd('effect give leader instant_health 1 4'); await sleep(600); // the setup hurts it, and below 10 health it rightly leaves chests alone
const { ActionManager } = await import('../mindcraft/src/agent/action_manager.js');
const { initModes } = await import('../mindcraft/src/agent/modes.js');
const agent = { bot, name: 'leader', shut_up: true, prompter: { getInitModes: () => null }, self_prompter: { isActive: () => false, stopLoop() {} }, history: { add() {} }, handleMessage() {}, openChat() {}, cleanKill: m => console.log(m),
    isIdle() { return !this.actions.executing; }, clearBotLogs() { bot.output = ''; bot.interrupt_code = false; },
    requestInterrupt() { bot.interrupt_code = true; bot.stopDigging(); bot.collectBlock.cancelTask(); bot.pathfinder.stop(); bot.pvp.stop(); } };
agent.actions = new ActionManager(agent); initModes(agent);
const mine = setInterval(async () => { try { await bot.modes.update(); } catch (e) { console.log('REFLEX', e.message); } }, 300);
for (const m of ['self_preservation', 'self_defense', 'cowardice', 'unstuck', 'night_shelter', 'hunting', 'foraging', 'cooking', 'gear_up', 'tidy_bags', 'item_collecting', 'torch_placing', 'elbow_room', 'idle_staring', 'cheat']) { try { bot.modes.setOn(m, false); } catch { /* not there */ } }
const t1 = Date.now(); let cuts = 0, was = '';
while (Date.now() - t1 < 150000 && !all()) {
    const label = agent.actions.currentActionLabel;
    if (label === 'mode:loot_chests' && was !== label && cuts < 3) { cuts++; await sleep(400); await agent.actions.stop(); cmd(`tp leader ${I + 13}.5 -60 0.5`); }
    was = agent.actions.currentActionLabel; await sleep(100);
}
clearInterval(mine);
check('interrupted three times, then loots it', all() && cuts === 3, `${got()}, cut off ${cuts} times, ${secs(t1)}`);

console.log(bad ? `${bad} failed` : 'all passed');
server.kill(); process.exit(bad ? 1 : 0);
