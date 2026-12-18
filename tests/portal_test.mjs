// What the leader got wrong on 2026-12-12: obsidian left lying, "bag full" with room on the stack, a loot chest ignored,
// junk dug back up, and swimming in a puddle. No model, throwaway server.
// Usage: node tests/portal_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55979, dir = path.join(ROOT, 'testserver', 'portal');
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

// 1. obsidian in awkward spots: in the floor, up on a wall, behind a slab
await fresh(0, 'diamond_pickaxe', 'cobblestone 20');
cmd('setblock 3 -61 0 obsidian'); cmd('setblock 5 -60 2 stone'); cmd('setblock 5 -59 2 stone'); cmd('setblock 5 -58 2 obsidian'); cmd('setblock 7 -61 -3 obsidian'); cmd('setblock 7 -60 -3 stone_slab');
await sleep(800);
let t = Date.now();
await skills.collectBlock(bot, 'obsidian', 3);
check('3 obsidian mined means 3 in the bag', count('obsidian') === 3, `${secs(t)}, has ${count('obsidian')} | ${bot.output}`);

// 2. jumping at the moment the dig starts must not make it take 47 s
await fresh(20, 'diamond_pickaxe'); cmd('setblock 22 -60 0 obsidian'); await sleep(600);
await bot.equip(bot.inventory.items().find(i => i.name === 'diamond_pickaxe'), 'hand');
bot.setControlState('jump', true); await sleep(150); while (bot.entity.onGround) await sleep(10); bot.setControlState('jump', false);
t = Date.now(); await Promise.race([bot.dig(bot.blockAt(new (await import('../mindcraft/node_modules/vec3/index.js')).default(22, -60, 0)), true).catch(() => {}), sleep(30000)]);
check('a hop does not slow the dig', Date.now() - t < 13000, secs(t));

// 3. no empty slot, but room on the obsidian stack
await fresh(40, 'diamond_pickaxe', 'obsidian 4', ...Array(34).fill('iron_helmet')); cmd('setblock 43 -60 0 obsidian'); await sleep(600);
const free = bot.inventory.emptySlotCount();
await skills.collectBlock(bot, 'obsidian', 1);
check('collects onto a stack with no empty slot', free === 0 && count('obsidian') === 5, `empty slots ${free}, obsidian ${count('obsidian')} | ${bot.output}`);

// 4. junk stays buried when the pick-up reflex runs right after
await fresh(60, 'iron_pickaxe', 'iron_sword', 'iron_sword', 'stone_sword', 'granite 40', 'cobblestone 150');
const dropped = await survival.dropJunk(bot);
await sleep(2500); await skills.pickupNearbyItems(bot);
check('pick-up reflex leaves buried junk alone', dropped?.length >= 4 && !count('granite') && !count('stone_sword') && count('iron_sword') === 1, `buried ${dropped?.join(', ')}; swords ${count('iron_sword')} granite ${count('granite')} | ${bot.output}`);
cmd('summon item 63 -59 2 {Item:{id:"minecraft:diamond",count:2}}'); await sleep(800);
await skills.pickupNearbyItems(bot);
check('but still picks up real drops', count('diamond') === 2, bot.output);

// 5. ruined portal chest
await fresh(80, 'diamond_pickaxe', 'cobblestone 30');
cmd('setblock 92 -60 4 chest'); await sleep(300);
['golden_helmet', 'obsidian 5', 'flint 3', 'golden_apple 1', 'gold_nugget 20', 'rotten_flesh 4', 'flint_and_steel'].forEach((g, i) => cmd(`item replace block 92 -60 4 container.${i * 3} with ${g}`));
cmd('setblock 92 -59 4 netherrack'); await sleep(1000);
const seen = survival.unopenedChests(bot, 16);
const opened = seen[0] && await skills.lootChest(bot, seen[0]);
await sleep(500);
check('loots the chest', opened && count('obsidian') === 5 && count('golden_apple') === 1 && count('flint_and_steel') === 1 && count('flint') === 3 && !count('rotten_flesh'), bot.output);
check('does not loot it twice', survival.unopenedChests(bot, 16).length === 0, JSON.stringify(survival.unopenedChests(bot, 16)));

// 5b. a full bag of junk on a floor it cannot dig: the junk goes into the chest, the pearl comes out
await fresh(100); cmd('fill 98 -61 -3 108 -61 3 bedrock'); cmd('setblock 104 -60 0 chest'); await sleep(300);
['ender_pearl 1', 'iron_leggings 1', 'bread 2'].forEach((g, i) => cmd(`item replace block 104 -60 0 container.${i} with ${g}`));
for (const g of ['diamond_pickaxe', ...Array(17).fill('iron_boots'), 'cobblestone 320', 'gravel 64', 'granite 64', 'diorite 64', 'andesite 64', 'flint 3', 'stone_sword', 'stone_sword', 'iron_sword', 'wooden_pickaxe', 'wooden_pickaxe', 'dirt 64', 'oak_sapling 3']) cmd(`give leader ${g}`);
await sleep(1500); const full = bot.inventory.emptySlotCount();
await skills.lootChest(bot, survival.unopenedChests(bot, 16)[0]); await sleep(500);
check('swaps junk for loot when the bag is full', full <= 1 && count('ender_pearl') === 1 && count('iron_leggings') === 1 && count('bread') === 2, `empty slots ${full} -> ${bot.inventory.emptySlotCount()} | ${bot.output}`);

// 6. head above a shallow stream is not drowning; head in deep water is
await fresh(120); cmd('fill 115 -60 -3 127 -56 3 stone'); cmd('fill 120 -60 0 120 -59 0 air'); cmd('fill 121 -59 0 123 -59 0 air'); cmd('setblock 123 -59 0 water'); cmd('tp leader 120.5 -60 0.5');
await sleep(4000);
let wet = 0; for (let i = 0; i < 40; i++) { if (survival.needsAir(bot)) wet++; await sleep(200); }
const at = bot.blockAt(bot.entity.position.offset(0, 1.62, 0));
check('a stream at eye level is not drowning', at?.name === 'water' && wet === 0, `block at head ${at?.name} level ${JSON.stringify(at?.getProperties?.())}, y ${bot.entity.position.y.toFixed(2)}, oxygen ${bot.oxygenLevel}, alarms ${wet}`);
await fresh(140); cmd('fill 135 -60 -3 147 -55 3 stone'); cmd('fill 139 -60 -1 141 -58 1 water'); cmd('tp leader 140.5 -60 0.5'); await sleep(300);
wet = 0; for (let i = 0; i < 12; i++) { if (survival.needsAir(bot)) wet++; await sleep(250); }
check('a flooded room still is', wet > 0, `alarms ${wet}`);
// 7. walled into a one-block water column
await fresh(160, 'iron_pickaxe'); cmd('fill 155 -60 -5 165 -50 5 stone'); cmd('fill 160 -60 0 160 -58 0 water'); cmd('tp leader 160.5 -60 0.5'); await sleep(1500);
t = Date.now(); await Promise.race([skills.goToPosition(bot, 172, -60, 0, 2).catch(e => { bot.output += e.message; }), sleep(90000)]);
check('digs out of a water column', bot.entity.position.x > 168, `${secs(t)}, x ${bot.entity.position.x.toFixed(1)} | ${bot.output}`);
// 8. waiting must leave the reflexes that keep it alive switched on
const paused = []; const stub = bot.modes; bot.modes = { ...stub, pause: m => paused.push(m) }; await skills.stay(bot, 1); bot.modes = stub;
check('!stay still fights back', !paused.some(m => /self_|cowardice|shelter/.test(m)), `pauses ${paused.join(', ')}`);
bot.quit();
server.kill();
console.log(bad ? `${bad} FAILED` : 'all passed');
process.exit(0);
