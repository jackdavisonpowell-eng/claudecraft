// A player's house next to a helper who needs wood, stone and a way through. Every scene runs with the protection off and then on.
// Usage: node tests/claims_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55989, dir = path.join(ROOT, 'testserver', 'claims');
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false',
    'enforce-secure-profile=false', 'level-type=minecraft\\:flat', 'generate-structures=false', 'spawn-monsters=false', 'spawn-animals=false', 'view-distance=5', 'spawn-protection=0'].join('\n') + '\n');
const server = spawn(JAVA, ['-Xmx1G', '-jar', path.join(ROOT, 'server', 'server.jar'), 'nogui'], { cwd: dir, windowsHide: true });
let slog = '';
server.stdout.on('data', d => { slog += d; });
const cmd = c => server.stdin.write(c + '\n');
while (!slog.includes('Done (')) await sleep(300);
process.chdir(path.join(ROOT, 'mindcraft'));
fs.rmSync('bots/claimer', { recursive: true, force: true });
const settings = await import('../mindcraft/src/agent/settings.js');
settings.setSettings({ host: '127.0.0.1', port: PORT, auth: 'offline', minecraft_version: '1.21.6', blocked_actions: [] });
const Vec3 = createRequire(path.join(ROOT, 'mindcraft/package.json'))('vec3');
const mc = await import('../mindcraft/src/utils/mcdata.js');
const skills = await import('../mindcraft/src/agent/library/skills.js');
const survival = await import('../mindcraft/src/agent/survival.js');
await import('../mindcraft/src/agent/agent.js');
const { guard, permitFor } = await import('../mindcraft/src/agent/claims.js');
const bot = mc.initBot('claimer');
bot.output = '';
bot.modes = { isOn: () => false, pause() {}, unpause() {} };
await new Promise(r => bot.once('spawn', r));
await bot.waitForChunksToLoad();
bot.autoEat.disable?.();
let on = false, bad = 0;
const agent = { bot, name: 'claimer', onOrder: 0 };
guard(agent, { on: () => on, boxes: () => [] });
const check = (name, ok, detail) => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} | ${detail}`); };
const count = n => bot.inventory.items().filter(i => i.name === n).reduce((s, i) => s + i.count, 0);
const fits = (p, ms) => Promise.race([p.catch(e => e.message), sleep(ms).then(() => 'slow')]);
cmd('gamerule doDaylightCycle false'); cmd('time set 1000');

// a cabin with log corners, plank walls and roof, no door on this side, a cobblestone garden wall and a chest out in the grass
const X = 12;
const cabin = async () => {
    bot.pathfinder.setGoal(null); bot.interrupt_code = false; bot.claims.placed.clear(); bot.claims.seen.clear();
    cmd('clear claimer'); cmd('kill @e[type=item]'); cmd('fill -5 -60 -14 45 -45 14 air'); cmd('fill -5 -61 -14 45 -61 14 grass_block'); cmd('fill -5 -63 -14 45 -62 14 dirt'); await sleep(400);
    cmd(`fill ${X} -60 -4 ${X + 8} -56 4 oak_planks hollow`); cmd(`fill ${X + 1} -60 -3 ${X + 7} -57 3 air`);
    for (const [x, z] of [[0, -4], [0, 4], [8, -4], [8, 4]]) cmd(`fill ${X + x} -60 ${z} ${X + x} -57 ${z} oak_log`);
    cmd(`setblock ${X - 1} -60 0 torch`); cmd(`fill ${X - 2} -60 -8 ${X + 9} -59 -8 cobblestone`); cmd(`fill ${X - 2} -59 -8 ${X + 9} -59 -8 oak_fence`); cmd(`setblock 2 -60 6 chest`);
    cmd('tp claimer 0.5 -60 0.5'); await sleep(1800);
    for (const i of ['iron_axe', 'iron_pickaxe', 'dirt 20']) cmd(`give claimer ${i}`);
    await sleep(900);
};
const list = () => { const n = new Map(); for (let x = X - 3; x <= X + 10; x++) for (let y = -60; y <= -55; y++) for (let z = -9; z <= 5; z++) { const b = bot.blockAt(new Vec3(x, y, z)); if (b && /planks|log|cobble|torch|fence/.test(b.name)) n.set(`${x} ${y} ${z}`, b.name); } return n; };
const standing = () => { const n = {}; for (let x = X - 3; x <= X + 10; x++) for (let y = -60; y <= -55; y++) for (let z = -9; z <= 5; z++) { const b = bot.blockAt(new Vec3(x, y, z)); if (b && /planks|log|cobble|torch|fence/.test(b.name)) n[b.name] = (n[b.name] || 0) + 1; } return Object.values(n).reduce((a, b) => a + b, 0); };

for (on of [false, true]) {
    const tag = on ? 'protected' : 'unprotected';
    await cabin(); let all = standing();
    cmd('place feature minecraft:oak 38 -60 0'); await sleep(600);
    await fits(skills.collectBlock(bot, 'oak_log', 3), 60000); await sleep(500);
    let gone = all - standing();
    check(`${tag}: 3 logs, cabin 12 blocks off, tree 38 off`, on ? !gone && count('oak_log') >= 3 : gone > 0, `${gone} blocks of the cabin gone, ${count('oak_log')} logs`);

    await cabin(); all = standing();
    cmd('fill 30 -60 8 33 -59 8 cobblestone'); cmd('fill 30 -60 9 33 -59 9 mossy_cobblestone'); await sleep(600);
    await fits(skills.collectBlock(bot, 'cobblestone', 3), 60000); await sleep(500);
    gone = all - standing();
    check(`${tag}: 3 cobblestone, garden wall near, ruin far`, on ? !gone && count('cobblestone') >= 3 : gone > 0, `${gone} blocks of the wall gone, ${count('cobblestone')} cobblestone`);

    await cabin(); all = standing();
    cmd(`fill ${X - 2} -60 -14 ${X - 2} -55 -5 bedrock`); cmd(`fill ${X - 2} -60 5 ${X - 2} -55 14 bedrock`); await sleep(500); all = standing(); // the house fills the only gap: through it, or over it
    const before = list();
    const r = await fits(skills.goToPosition(bot, X + 14, -60, 0, 2), 60000); await sleep(500);
    gone = all - standing();
    check(`${tag}: the way leads through the house`, on ? !gone : true, `${gone} blocks gone, arrived ${bot.entity.position.distanceTo(new Vec3(X + 14.5, -60, 0.5)) < 5} (${String(r).slice(0, 60)}) ${[...before].filter(([k]) => !list().has(k)).slice(0, 6).map(([k, n]) => `${n} ${k}`).join(', ')}`);

    await cabin(); cmd('setblock 5 -60 -6 chest'); cmd('fill 3 -61 -8 7 -61 -4 mossy_cobblestone'); await sleep(600);
    const loot = survival.unopenedChests(bot, 16).map(p => `${p.x} ${p.z}`);
    check(`${tag}: whose chest is it`, loot.includes('5 -6') && loot.includes('2 6') === !on, `sees as loot: ${loot.join(', ')}`);
}
await cabin();
const plank = bot.blockAt(new Vec3(X, -59, 1)), said = await bot.dig(plank).then(() => 'dug', e => e.message);
check('a plank of the cabin by hand', /belongs/.test(said) && bot.blockAt(plank.position).name === 'oak_planks', said);
agent.heard = { from: 'claimer', text: 'get me 10 oak planks', t: Date.now() };
check('"get me 10 oak planks" is no leave to take the house', permitFor(agent, 'oak_planks') === null, String(permitFor(agent, 'oak_planks')));
agent.heard.text = 'tear that plank wall down'; cmd(`tp claimer ${X - 3}.5 -60 1.5`); await sleep(800);
bot.claims.permit = permitFor(agent, 'oak_planks'); await fits(skills.collectBlock(bot, 'oak_planks', 2), 40000); bot.claims.permit = null;
check('the player orders planks taken down', count('oak_planks') >= 2, `${count('oak_planks')} planks`);
await cabin(); cmd('give claimer crafting_table'); await sleep(700);
await fits(skills.placeBlock(bot, 'crafting_table', 3, -60, 2), 15000); await sleep(400); const stood = bot.blockAt(new Vec3(3, -60, 2)).name;
await fits(skills.collectBlock(bot, 'crafting_table', 1), 20000); await sleep(400);
check('his own workbench', stood === 'crafting_table' && count('crafting_table') === 1, `stood: ${stood}, back in the bag: ${count('crafting_table')}`);
// a plain stone box, no door and no torch, and a log wall: nothing on them says that somebody lives there
await cabin(); cmd('fill 4 -60 -5 8 -57 -1 cobblestone hollow'); cmd('fill 4 -60 2 4 -58 7 oak_log'); cmd('fill 30 -60 8 33 -59 8 mossy_cobblestone'); cmd('fill 30 -58 8 33 -58 8 cobblestone'); cmd('setblock 2 -60 6 air'); await sleep(900);
const box = () => { let n = 0; for (let x = 4; x <= 8; x++) for (let y = -60; y <= -57; y++) for (let z = -5; z <= 7; z++) if (/cobble|log/.test(bot.blockAt(new Vec3(x, y, z))?.name || '')) n++; return n; };
const whole = box();
await fits(skills.collectBlock(bot, 'cobblestone', 3), 60000); await fits(skills.collectBlock(bot, 'oak_log', 1), 30000); await sleep(400);
check('a plain stone box and a bare log wall', whole > 60 && box() === whole && count('cobblestone') >= 3, `${whole - box()} of ${whole} blocks gone, ${count('cobblestone')} cobblestone from the ruin`);
// real trees still count as trees
await cabin(); cmd('setblock 2 -60 6 air'); cmd('place feature minecraft:oak 3 -60 -6'); await sleep(900);
await fits(skills.collectBlock(bot, 'oak_log', 3), 60000); await sleep(400);
check('a tree that grew', count('oak_log') >= 3, `${count('oak_log')} logs`);
// walled in with stone he does not know: he must still get out
await cabin(); cmd('fill -1 -60 -1 1 -57 1 cobblestone hollow'); cmd('fill 0 -60 0 0 -58 0 air'); cmd('tp claimer 0.5 -60 0.5'); await sleep(900);
await fits(skills.goToPosition(bot, -4, -60, 8, 2), 40000);
check('shut in by stone that is not on his list', bot.entity.position.distanceTo(new Vec3(-3.5, -60, 8.5)) < 5, `now at ${bot.entity.position.floored()}`);
// bread in the player's chest
await cabin(); cmd('item replace block 2 -60 6 container.0 with bread 10'); await sleep(500);
await fits(skills.takeFromChest(bot, 'bread', 4), 20000); const alone = count('bread'); agent.onOrder = 1;
await fits(skills.takeFromChest(bot, 'bread', 4), 20000); agent.onOrder = 0; await sleep(300);
check("bread from the player's chest", alone === 0 && count('bread') === 4, `by himself ${alone}, when asked ${count('bread')}`);
console.log(bad ? `${bad} failed` : 'all passed');
bot.quit(); server.kill(); setTimeout(() => process.exit(bad ? 1 : 0), 500);
