// Losing fights: does the bot live through them? No model, throwaway server. Compare versions by swapping survival.js.
// Usage: node tests/pearl_test.mjs [rounds]
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55983, dir = path.join(ROOT, 'testserver', 'fight');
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

const world = await import('../mindcraft/src/agent/library/world.js');
cmd('time set 18000'); cmd('gamerule doMobSpawning false'); cmd('gamerule doImmediateRespawn true');
const iron = () => { for (const [slot, piece] of [['head', 'helmet'], ['chest', 'chestplate'], ['legs', 'leggings'], ['feet', 'boots']]) cmd(`item replace entity leader armor.${slot} with iron_${piece}`); };
const nether = await import('../mindcraft/src/agent/library/nether.js');
let deaths = 0; bot.on('death', () => { deaths++; });
// --reflexes: the real reflexes run beside the hunt, with a bag full of junk. Without them this missed that chores ended every long hunt.
const cut = {}; let hunt = () => nether.huntPearls(bot, 2);
if (process.argv.includes('--reflexes')) {
    const { ActionManager } = await import('../mindcraft/src/agent/action_manager.js');
    const { initModes } = await import('../mindcraft/src/agent/modes.js');
    const agent = { bot, name: 'leader', shut_up: true, prompter: { getInitModes: () => null }, self_prompter: { isActive: () => false, stopLoop() {} }, history: { add() {} }, handleMessage() {}, openChat() {}, cleanKill: m => console.log('KILLED', m),
        isIdle() { return !this.actions.executing; }, clearBotLogs() { bot.output = ''; bot.interrupt_code = false; },
        requestInterrupt() { bot.interrupt_code = true; bot.stopDigging(); bot.collectBlock.cancelTask(); bot.pathfinder.stop(); bot.pvp.stop(); } };
    agent.actions = new ActionManager(agent); initModes(agent);
    for (const m of ['idle_staring', 'cheat', 'cowardice', 'night_shelter']) bot.modes.setOn(m, false);
    let busy = false, label = '';
    setInterval(async () => { if (busy || bot.health <= 0) return; busy = true; try { await Promise.race([bot.modes.update(), sleep(5000)]); } catch (e) { console.log('REFLEX', e.message); } busy = false;
        const now = agent.actions.currentActionLabel; if (now !== label && now?.startsWith('mode:')) cut[now] = (cut[now] ?? 0) + 1; label = now; }, 300);
    setInterval(() => survival.eatToHeal(bot), 4000);
    hunt = async () => { const r = await agent.actions.runAction('action:huntPearls', () => nether.huntPearls(bot, 2)); bot.output = `${r.interrupted ? 'CUT SHORT ' : ''}${r.message ?? ''}`; return count('ender_pearl') > 0; };
}
for (let round = 0; round < Number(process.argv[2] || 2); round++) {
    const x = 100 + round * 80; cmd('gamemode creative leader'); cmd('kill @e[type=!player]');
    await fresh(x, 'cobblestone 64', 'cooked_beef 8', 'iron_sword'); iron(); cmd('gamemode survival leader'); await sleep(800);
    if (process.argv.includes('--reflexes')) { for (const j of ['granite', 'diorite', 'andesite', 'tuff', 'calcite', 'gravel', 'sand', 'poppy', 'dandelion', 'cornflower', 'allium', 'lilac', 'peony', 'oak_sapling', 'birch_sapling', 'oak_slab', 'oak_stairs', 'cobblestone_wall', 'wheat_seeds', 'leather', 'feather', 'ink_sac', 'string', 'paper', 'egg', 'book', 'sugar', 'wheat', 'redstone', 'coal']) cmd(`give leader ${j} 20`); cmd('gamerule doMobSpawning false'); await sleep(1000); }
    for (const k in cut) delete cut[k];
    for (const [dx, dz] of [[14, 3], [18, -8], [-16, 6]]) cmd(`summon enderman ${x + dx} -60 ${dz}`);
    await sleep(1500);
    const t = Date.now(), d0 = deaths; let low = 20; const hurt = () => { low = Math.min(low, bot.health); }; bot.on('health', hurt);
    const ok = await Promise.race([hunt().catch(e => { bot.output += 'THROWS ' + e.stack; }), sleep(250000).then(() => 'TIMEOUT')]);
    bot.removeListener('health', hurt);
    check(`round ${round + 1}`, deaths === d0 && (ok === true || /No more endermen/.test(bot.output)), `${secs(t)} pearls ${count('ender_pearl')} lowest health ${low.toFixed(1)} reflexes ${JSON.stringify(cut)} | ${bot.output}`);
}
console.log(bad ? `${bad} FAILED` : 'all passed');
bot.quit(); server.kill(); setTimeout(() => process.exit(0), 500);
