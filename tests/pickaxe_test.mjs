// A bot without a pickaxe makes one from whatever it has, or digs itself out by hand. Usage: node tests/pickaxe_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55971, dir = path.join(ROOT, 'testserver', 'pickaxe');
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false',
    'enforce-secure-profile=false', 'level-type=minecraft\\:flat', 'difficulty=normal', 'spawn-monsters=false', 'spawn-animals=false', 'view-distance=4', 'spawn-protection=0'].join('\n') + '\n');
const server = spawn(JAVA, ['-Xmx600M', '-jar', path.join(ROOT, 'server', 'server.jar'), 'nogui'], { cwd: dir });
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


cmd('gamemode survival leader'); cmd('gamerule doMobSpawning false'); cmd('time set day');
const nether = await import('../mindcraft/src/agent/library/nether.js'), coach = await import('../mindcraft/src/agent/coach.js');
fs.rmSync('./bots/leader/coach.json', { force: true });
await fresh(0);
const { ActionManager } = await import('../mindcraft/src/agent/action_manager.js');
const { initModes } = await import('../mindcraft/src/agent/modes.js');
const agent = { bot, name: 'leader', shut_up: true, prompter: { getInitModes: () => null }, self_prompter: { isActive: () => false, stopLoop() {} }, history: { add() {} }, handleMessage() {}, openChat() {}, cleanKill: m => console.log(m),
    isIdle() { return !this.actions.executing; }, clearBotLogs() { bot.output = ''; bot.interrupt_code = false; },
    requestInterrupt() { bot.interrupt_code = true; bot.stopDigging(); bot.collectBlock.cancelTask(); bot.pathfinder.stop(); bot.pvp.stop(); } };
agent.actions = new ActionManager(agent); initModes(agent);
for (const m of ['idle_staring', 'cheat', 'cowardice', 'unstuck']) bot.modes.setOn(m, false);
let busy = false; const cuts = {}; let last = '';
setInterval(async () => { if (!busy) { busy = true; try { await Promise.race([bot.modes.update(), sleep(5000)]); } catch (e) { console.log('REFLEX', e.message); } busy = false; } const l = agent.actions.currentActionLabel; if (l !== last && l?.startsWith('mode:')) cuts[l] = (cuts[l] ?? 0) + 1; last = l; }, 100);


const picks = () => bot.inventory.items().filter(i => i.name.endsWith('_pickaxe')).map(i => i.name).join(' ');
const real = Date.now; let skew = 0; Date.now = () => real() + skew;
const made = async (name, items, want) => {
    skew += 600000; // the reflex waits 90 s between crafts, and 5 min after a failure
    cmd('fill -4 -60 -4 4 -57 4 air'); await fresh(0, ...items);
    const before = items.some(i => /pickaxe/.test(i)) ? 'iron_pickaxe' : '', t0 = Date.now();
    for (let t = 0; t < 110 && !picks().replace(before, '').includes(want); t++) await sleep(250);
    check(name, picks().replace(before, '').includes(want), `${picks() || 'no pickaxe'} after ${secs(t0)} | next step: ${coach.nextStep(bot).slice(0, 110)}`);
};
if (!process.argv.includes('--hole')) {
    await made('solo_15 in the nether', ['stick 2', 'blackstone 13', 'crafting_table', 'birch_planks 2', 'netherrack 31'], 'stone_pickaxe');
    await made('nether trees', ['crimson_stem 3', 'blackstone 3'], 'stone_pickaxe');
    await made('nether trees, no stone', ['warped_stem 3'], 'wooden_pickaxe');
    await made('deepslate', ['stick 2', 'cobbled_deepslate 3', 'crafting_table'], 'stone_pickaxe');
    await made('a spare before the last one breaks', ['iron_sword', 'iron_pickaxe[damage=170]', 'cobblestone 10', 'oak_log 2', 'crafting_table'], 'stone_pickaxe');
    await fresh(0, 'iron_sword', 'iron_pickaxe', 'cobblestone 10', 'oak_log 2', 'crafting_table'); skew += 600000; await sleep(4000);
    check('a good pickaxe needs no spare', picks() === 'iron_pickaxe', picks());
    await fresh(0, 'cobblestone 10');
    check('nothing to make one from', /logs/.test(coach.nextStep(bot)), coach.nextStep(bot).slice(0, 160));
}
if (process.argv.includes('--magma')) { // not solved yet: it dies here
cmd('fill 80 -61 -6 100 -61 6 magma_block'); await fresh(90, 'stone_pickaxe'); cmd('fill 92 -60 -2 94 -59 2 stone'); await sleep(800);
{ const hp = bot.health; let low = hp; const t = setInterval(() => { low = Math.min(low, bot.health); }, 100);
  await skills.goToPosition(bot, 97, -60, 0, 1).catch(() => {}); for (let k = 0; k < 20; k++) await sleep(500); clearInterval(t);
  check('magma does not burn', low >= hp - 1 && bot.entity.position.x > 94, `lowest ${low} of ${hp}, at ${bot.entity.position.floored()}`); } }
// solo_19's hole, block for block: knee deep in water, one block of air, rock all around. It sat there for ten hours
cmd('tp leader 60.5 -60 0.5'); cmd('clear leader'); await sleep(1500);
cmd('fill 50 -60 -10 70 -36 10 deepslate'); cmd('fill 60 -56 0 60 -55 0 water'); cmd('fill 61 -55 0 61 -55 0 water'); cmd('setblock 60 -55 1 water');
for (const p of ['60 -54 0', '61 -54 0', '60 -54 1', '61 -53 0', '60 -53 1', '60 -52 1', '60 -51 1']) cmd(`setblock ${p} air`);
cmd('tp leader 60.3 -54.8 0.3'); if (!process.argv.includes('--empty')) cmd('give leader gravel 1'); bot.modes.setOn('unstuck', true); await sleep(2500);
for (const m of Object.keys(cuts)) delete cuts[m];
let alarms = 0; const quiet = Date.now();
while (Date.now() - quiet < 25000) { if (survival.headStuck(bot)) alarms++; await sleep(50); }
check('no false alarm in the water', !cuts['mode:self_preservation'], `${cuts['mode:self_preservation'] ?? 0} cuts, eyes in the rock ${alarms} times of 500, at ${bot.entity.position.toString()}`);
bot.output = ''; const t0 = Date.now();
for (let n = 0; n < 3 && bot.entity.position.y < -50 && bot.health > 0; n++) { const r = await agent.actions.runAction('action:goToSurface', async () => { await skills.goToSurface(bot); }, { timeout: 4 }); console.log('  ', bot.entity.position.toString(), String(r.message).trim().replace(/\n/g, ' / ').slice(0, 400)); }
check('out of the hole with bare hands', bot.entity.position.y > -50 && bot.health > 0, `y ${bot.entity.position.y.toFixed(1)}, health ${bot.health}, ${secs(t0)}, cuts ${JSON.stringify(cuts)}`);
cmd('stop'); await sleep(2500); server.kill(); console.log(bad ? `${bad} FAILED` : 'ALL PASS'); process.exit(bad ? 1 : 0);
