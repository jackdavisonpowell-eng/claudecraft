// Losing fights: does the bot live through them? No model, throwaway server. Compare versions by swapping survival.js.
// Usage: node tests/pearl_test.mjs [rounds]
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55986, dir = path.join(ROOT, 'testserver', 'blaze');
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false',
    'enforce-secure-profile=false', 'level-type=minecraft\\:flat', 'difficulty=normal', 'spawn-monsters=true', 'spawn-animals=false', 'view-distance=4', 'spawn-protection=0'].join('\n') + '\n');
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
// a blaze spawner on a fortress platform in the nether, the way solo_3 found it. Usage: node tests/blaze_test.mjs [rounds] [noshield] [--reflexes]
// --reflexes: the real reflexes and action manager run beside the hunt, like in the game. Without them this test missed that "I'm on fire" ended every live hunt.
const cut = {};
let hunt = () => nether.huntBlazes(bot, 6);
if (process.argv.includes('--reflexes')) {
    const { ActionManager } = await import('../mindcraft/src/agent/action_manager.js');
    const { initModes } = await import('../mindcraft/src/agent/modes.js');
    const agent = { bot, name: 'leader', shut_up: true, prompter: { getInitModes: () => null }, self_prompter: { isActive: () => false, stopLoop() {} }, history: { add() {} }, handleMessage() {}, openChat() {}, cleanKill: m => console.log('KILLED', m),
        isIdle() { return !this.actions.executing; }, clearBotLogs() { bot.output = ''; bot.interrupt_code = false; },
        requestInterrupt() { bot.interrupt_code = true; bot.stopDigging(); bot.collectBlock.cancelTask(); bot.pathfinder.stop(); bot.pvp.stop(); } };
    agent.actions = new ActionManager(agent); initModes(agent);
    for (const m of ['idle_staring', 'cheat', 'cowardice']) bot.modes.setOn(m, false);
    let busy = false, label = '';
    setInterval(async () => { if (busy || bot.health <= 0) return; busy = true; try { await Promise.race([bot.modes.update(), sleep(5000)]); } catch (e) { console.log('REFLEX', e.message); } busy = false;
        const now = agent.actions.currentActionLabel; if (now !== label && now?.startsWith('mode:')) cut[now] = (cut[now] ?? 0) + 1; label = now; }, 300);
    setInterval(() => survival.eatToHeal(bot), 4000);
    hunt = async () => { const r = await agent.actions.runAction('action:huntBlazes', () => nether.huntBlazes(bot, 6)); bot.output = `${r.interrupted ? 'CUT SHORT ' : ''}${r.message ?? ''}`; };
}
const wither = process.argv.includes('--wither') ? Number(process.argv[process.argv.indexOf('--wither') + 1]) : 0; // solo_3 lost 6 rods to one, at full health in iron
if (wither) cmd('gamerule doMobSpawning false');
let deaths = 0, rods = 0; bot.on('death', () => { deaths++; });
cmd(`gamerule doMobSpawning ${!wither}`); cmd('gamerule keepInventory false');
for (let round = 0; round < Number(process.argv[2] || 2); round++) {
    const x = 200 + round * 100; cmd('gamemode creative leader'); cmd(`execute in minecraft:the_nether run tp leader ${x}.5 81 0.5`); await sleep(3500);
    cmd(`execute in minecraft:the_nether run fill ${x - 14} 80 -12 ${x + 26} 80 12 nether_bricks`); cmd(`execute in minecraft:the_nether run fill ${x - 14} 81 -12 ${x + 26} 88 12 air`);
    cmd(`execute in minecraft:the_nether run fill ${x + 5} 81 2 ${x + 5} 83 6 nether_bricks`);
    if (!wither) cmd(`execute in minecraft:the_nether run setblock ${x + 14} 81 0 spawner{SpawnData:{entity:{id:"minecraft:blaze"}},Delay:20} replace`);
    cmd('clear leader'); await sleep(500); for (const i of ['cobblestone 64', 'cooked_beef 12', 'iron_sword']) cmd(`give leader ${i}`); iron();
    if (process.argv[3] !== 'noshield') cmd('item replace entity leader weapon.offhand with shield');
    cmd(`execute in minecraft:the_nether run tp leader ${x}.5 81 0.5`); cmd('gamemode survival leader'); await sleep(1500); for (let w = 0; w < 40 && !count('iron_sword'); w++) await sleep(250);
    cmd('effect give leader instant_health 1 10'); cmd('effect give leader saturation 1 20'); await sleep(1500); cmd('effect clear leader');
    for (let i = 0; i < wither; i++) cmd(`execute in minecraft:the_nether run summon wither_skeleton ${x + 7 + i} 81 ${-3 * i}.5 {PersistenceRequired:1b,equipment:{mainhand:{id:"minecraft:stone_sword",count:1}}}`);
    if (wither) await sleep(600);
    for (const k in cut) delete cut[k]; bot.output = ''; const t = Date.now(), d0 = deaths; let low = 20; const hurt = () => { low = Math.min(low, bot.health); }; bot.on('health', hurt);
    const tick = process.argv.includes('--trace') && setInterval(() => { const p = bot.entity.position, b = Object.values(bot.entities).filter(e => e.name === 'blaze').map(e => `${e.position.distanceTo(p).toFixed(0)}${e.position.y - p.y > 2 ? '^' : ''}${Number(e.metadata?.[16]) & 1 ? '*' : ''}`); console.log('  ', ((Date.now() - t) / 1000).toFixed(0), p.x.toFixed(1), p.y.toFixed(1), p.z.toFixed(1), 'hp', bot.health.toFixed(0), 'food', bot.food, 'hand', bot.heldItem?.name, 'off', bot.inventory.slots[45]?.name, 'blazes', b.join(' ')); }, 1500);
    await Promise.race([hunt().catch(e => { bot.output += 'THROWS ' + e.stack; }), new Promise(r => bot.once('death', r)), sleep(420000)]);
    bot.interrupt_code = true; await sleep(1200); bot.interrupt_code = false; clearInterval(tick); const nest = bot.findBlock({ matching: bot.registry.blocksByName.spawner.id, maxDistance: 48 }); cmd('execute in minecraft:the_nether run kill @e[type=blaze]'); await sleep(2500); bot.removeListener('health', hurt); rods += count('blaze_rod');
    check(`round ${round + 1}`, deaths === d0 && (wither || count('blaze_rod') > 0), `${secs(t)} rods ${count('blaze_rod')} lowest health ${low.toFixed(1)} now ${bot.health.toFixed(0)} food left ${count('cooked_beef')} spawner ${nest ? 'still there' : 'GONE'} skeletons left ${Object.values(bot.entities).filter(e => e.name === 'wither_skeleton').length} reflexes ${JSON.stringify(cut)} | ${bot.output.slice(-300)}`);
    if (deaths > d0) await sleep(3000);
}
console.log(`rods ${rods}, deaths ${deaths}`);
bot.quit(); server.kill(); setTimeout(() => process.exit(0), 500);
