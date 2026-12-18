// Usage: node tests/bridge_test.mjs [rounds] [share of placements lost] [--regoal] [--diagonal] [--trace]
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55997, dir = path.join(ROOT, 'testserver', 'bridge');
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


// Crossing a wide gap while the server misses some of the placements, as it does in the live game: bots stood on blocks that were never there.
const share = Number(process.argv[3] ?? 0.25), write = bot._client.write; let lost = 0, sent = 0, on = false, seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
bot._client.write = function (name, data) {
    if (on && name === 'block_place') {
        sent++;
        if (rnd() < share) {
            lost++; const d = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]][data.direction], p = bot.entity.position.clone().set(data.location.x + d[0], data.location.y + d[1], data.location.z + d[2]);
            if (rnd() < 0.5) setTimeout(() => bot.world.setBlockStateId(p, 0), 60); // refused: the server answers "still air"
            return; // or never heard: no answer at all
        }
    }
    return write.call(this, name, data);
};
const pf = (await import('../mindcraft/node_modules/mineflayer-pathfinder/index.js')).default;
let died = 0, fell = 0, over = 0; bot.on('death', () => { died++; });
cmd('gamerule doImmediateRespawn true'); cmd('gamerule doMobSpawning false'); cmd('gamerule keepInventory true'); cmd('forceload add -16 -16 160 160');
// --trace: the last 2 seconds before a fall, tick by tick
const ticks = [], note = t => { ticks.push(t); if (ticks.length > 60) ticks.shift(); }, f2 = v => v.toFixed(2);
if (process.argv.includes('--trace')) {
    bot.on('physicsTick', () => { const p = bot.entity.position, v = bot.entity.velocity; note(`${f2(p.x)} ${f2(p.y)} ${f2(p.z)} v ${f2(v.x)} ${f2(v.z)} ${bot.entity.onGround ? 'ground' : 'air'} ${['forward', 'back', 'sneak', 'jump', 'sprint'].filter(k => bot.getControlState(k)).join('+')}`); });
    bot.on('path_update', r => note(`  PATH ${r.status} ${r.path.slice(0, 4).map(n => `${n.x},${n.y},${n.z}${n.toPlace.length ? ' put ' + n.toPlace.map(b => `${b.x},${b.y},${b.z}>${b.dx},${b.dy},${b.dz}`).join('/') : ''}`).join(' | ')}`));
    bot.on('path_reset', r => note(`  RESET ${r}`)); bot.on('goal_updated', () => note('  NEW GOAL'));
    bot.on('blockPlaced', (o, n) => note(`  PLACED ${n.position}`));
}
const rounds = Number(process.argv[2] || 8);
for (let i = 0; i < rounds; i++) {
    const z = i * 12, y = 0, diag = i % 2 || process.argv.includes('--diagonal') ? 6 : 0; on = false;
    cmd('gamemode creative leader'); await fresh(0, 'cobblestone 64', 'dirt 64', 'iron_pickaxe'); cmd(`fill 0 ${y} ${z - 2} 4 ${y} ${z + 2} stone`); cmd(`fill 22 ${y} ${z - 2 + diag} 27 ${y} ${z + 2 + diag} stone`);
    cmd(`tp leader 2.5 ${y + 1} ${z}.5`); await sleep(1800); cmd('gamemode survival leader'); cmd('effect give leader instant_health 1 4'); await sleep(700);
    const t = Date.now(); bot.output = ''; on = true; const l0 = lost;
    const walk = !process.argv.includes('--regoal') ? skills.goToPosition(bot, 25, y + 1, z + diag, 1).catch(() => {}) : (async () => { const m = new pf.Movements(bot); bot.pathfinder.setMovements(m); bot.pathfinder.setGoal(new pf.goals.GoalNear(25, y + 1, z + diag, 1)); while (bot.entity.position.x < 24 && on) await sleep(100); })();
    // --regoal: told to go on somewhere else in the middle of it, like a reflex, a new command or the next hop of !travel does
    const nudge = process.argv.includes('--regoal') && setInterval(() => { bot.pathfinder.setGoal(new pf.goals.GoalNear(25, y + 1, z + diag, 1)); }, 1300);
    let down = false; while (Date.now() - t < 75000 && !down) { if (await Promise.race([walk.then(() => true), sleep(100).then(() => false)])) break; if (bot.entity.position.y < y - 3) down = true; }
    clearInterval(nudge); on = false; const ok = !down && bot.entity.position.x > 21; if (down) fell++; if (ok) over++; bot.pathfinder.setGoal(null); try { bot.pathfinder.stop(); } catch { /* already */ }
    if (down && ticks.length) console.log(ticks.join('\n'));
    console.log(`${ok ? 'OVER' : down ? 'FELL' : 'STOPPED'} ${diag ? 'diagonal' : 'straight'} | ${secs(t)}, ${lost - l0} placements lost, at ${bot.entity.position.floored()}`);
    cmd('gamemode creative leader'); await sleep(300);
}
check('nobody falls', fell === 0, `${over} of ${rounds} across, ${fell} fell, ${lost} of ${sent} placements lost`);
console.log(bad ? `${bad} failed` : 'all passed');
bot.quit(); server.kill(); setTimeout(() => process.exit(bad ? 1 : 0), 500);
