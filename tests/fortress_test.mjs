// Looks for a fortress in a real nether, mobs and all, with the reflexes on. Usage: node tests/fortress_test.mjs [seed] [minutes] [--trip east]
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55973, dir = path.join(ROOT, 'testserver', 'fortress');
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false',
    'enforce-secure-profile=false', `level-seed=${process.argv[2] || 'arena-a'}`, 'difficulty=normal', 'spawn-monsters=true', 'spawn-animals=false', 'view-distance=6', 'simulation-distance=4', 'spawn-protection=0'].join('\n') + '\n');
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


cmd('gamemode survival leader');  cmd('time set day');
const nether = await import('../mindcraft/src/agent/library/nether.js'), coach = await import('../mindcraft/src/agent/coach.js');
fs.rmSync('./bots/leader/coach.json', { force: true });
const { ActionManager } = await import('../mindcraft/src/agent/action_manager.js');
const { initModes } = await import('../mindcraft/src/agent/modes.js');
const agent = { bot, name: 'leader', shut_up: true, prompter: { getInitModes: () => null }, self_prompter: { isActive: () => false, stopLoop() {} }, history: { add() {} }, handleMessage() {}, openChat() {}, cleanKill: m => console.log(m),
    isIdle() { return !this.actions.executing; }, clearBotLogs() { bot.output = ''; bot.interrupt_code = false; },
    requestInterrupt() { bot.interrupt_code = true; bot.stopDigging(); bot.collectBlock.cancelTask(); bot.pathfinder.stop(); bot.pvp.stop(); } };
agent.actions = new ActionManager(agent); initModes(agent);
for (const m of ['idle_staring', 'cheat', 'cowardice', 'unstuck']) bot.modes.setOn(m, false);
let busy = false; const cuts = {}; let last = '';
setInterval(async () => { if (!busy) { busy = true; try { await Promise.race([bot.modes.update(), sleep(5000)]); } catch (e) { console.log('REFLEX', e.message); } busy = false; } const l = agent.actions.currentActionLabel; if (l !== last && l?.startsWith('mode:')) cuts[l] = (cuts[l] ?? 0) + 1; last = l; }, 100);



// a portal's worth of room in the rock over the lava sea, then out on its own
cmd('execute in minecraft:the_nether run forceload add 0 0'); await sleep(6000);
cmd('execute in minecraft:the_nether run fill -2 64 -2 2 64 2 netherrack'); cmd('execute in minecraft:the_nether run fill -2 65 -2 2 68 2 air'); cmd('execute in minecraft:the_nether run tp leader 0.5 65 0.5');
await sleep(5000); cmd('clear leader');
for (const i of ['iron_sword', 'iron_pickaxe', 'stone_pickaxe 1', 'cobblestone 64', 'cooked_beef 20', 'oak_log 8']) cmd(`give leader ${i}`);
cmd('item replace entity leader weapon.offhand with shield');
for (const [s, p] of [['head', 'helmet'], ['chest', 'chestplate'], ['legs', 'leggings'], ['feet', 'boots']]) cmd(`item replace entity leader armor.${s} with iron_${p}`);
await sleep(2000); for (const m of ['unstuck']) bot.modes.setOn(m, true); bot.autoEat.enable?.();
let died = 0; bot.on('death', () => { died++; });
const t0 = Date.now(), limit = Number(process.argv[3] || 8) * 60000; let found = false, calls = 0, walked = 0, low = 20, was = bot.entity.position.clone();
bot.on('health', () => { low = Math.min(low, bot.health); }); const meter = setInterval(() => { const p = bot.entity.position; const d = p.distanceTo(was); if (d < 40) walked += d; was = p.clone(); coach.lookAround(bot); }, 1000);
if (process.argv.includes('--trip')) { // out with !travel and home again to where the portal would be
    const dir = process.argv[process.argv.indexOf('--trip') + 1], tell = r => console.log(`  ${secs(t0)} at ${bot.entity.position.floored()} hp ${bot.health.toFixed(0)} | ${String(r.message).trim().split('\n').filter(l => !/path/i.test(l)).join(' / ').slice(0, 200)}`);
    const there = () => Math.max(Math.abs(bot.entity.position.x), Math.abs(bot.entity.position.z)) > 130, home = () => bot.entity.position.distanceTo({ x: 0.5, y: 65, z: 0.5 }) < 4;
    while (!there() && !died && Date.now() - t0 < limit / 2) { tell(await agent.actions.runAction('action:travel', async () => { await skills.travel(bot, dir, 150); }, { timeout: 5 })); await sleep(1000); }
    check('150 blocks out', there() && !died, `${secs(t0)}, deaths ${died}, lowest ${low.toFixed(1)}`);
    while (!home() && !died && Date.now() - t0 < limit) { tell(await agent.actions.runAction('action:goToCoordinates', async () => { await skills.goToPosition(bot, 0, 65, 0, 2); }, { timeout: 5 })); await sleep(1000); }
    check('and home', home() && !died, `${secs(t0)}, deaths ${died}, lowest ${low.toFixed(1)}, cuts ${JSON.stringify(cuts)}`);
    server.kill(); process.exit(bad ? 1 : 0);
}
while (!found && !died && Date.now() - t0 < limit) {
    bot.output = ''; calls++;
    const r = await agent.actions.runAction('action:findFortress', async () => { found = await nether.findFortress(bot); }, { timeout: 5 });
    console.log(`  ${secs(t0)} looked ${(coach.recall(bot, 'looked') ?? []).length} at ${bot.entity.position.floored()} hp ${bot.health.toFixed(0)} | ${String(r.message).trim().split('\n').filter(l => !/path/i.test(l)).join(' / ').slice(0, 260)}`);
    await sleep(1500);
}
clearInterval(meter);
const took = (Date.now() - t0) / 1000;
check('found a fortress', found, `${took.toFixed(0)} s, ${calls} calls, ${walked.toFixed(0)} blocks walked (${(walked / took).toFixed(2)} a second), deaths ${died}, lowest ${low.toFixed(1)}, cuts ${JSON.stringify(cuts)}, fortress ${JSON.stringify(coach.recall(bot, 'fortress'))}`);
server.kill(); console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
