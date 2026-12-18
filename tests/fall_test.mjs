// Up on its own one-wide bridge or tower, told to move away or pulled off mid-step: does it fall? Usage: node tests/fall_test.mjs [rounds]
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55985, dir = path.join(ROOT, 'testserver', 'fall');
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



cmd('gamerule doImmediateRespawn true');
let falls = 0, total = 0;
for (let round = 0; round < Number(process.argv[2] || 3); round++) for (const [name, build, at, mid] of [
    ['end of a bridge', x => [`fill ${x} -36 0 ${x + 12} -36 0 cobblestone`], x => [x + 12, 0], true],
    ['middle of a bridge', x => [`fill ${x} -36 0 ${x + 12} -36 0 cobblestone`], x => [x + 6, 0], false],
    ['top of a tower', x => [`fill ${x} -60 0 ${x} -36 0 cobblestone`], x => [x, 0], false],
    ['bridge with a bend', x => [`fill ${x} -36 0 ${x + 5} -36 0 cobblestone`, `fill ${x + 5} -36 0 ${x + 5} -36 6 cobblestone`], x => [x + 5, 0], false]]) {
    const x = 100 + total * 40; await fresh(x, 'cobblestone 32'); cmd('gamemode creative leader'); for (const c of build(x)) cmd(c); await sleep(300);
    const [px, pz] = at(x); cmd(`tp leader ${px}.5 -35 ${pz}.5`); await sleep(400); cmd('gamemode survival leader'); await sleep(700);
    let died = false; const d = () => { died = true; }; bot.once('death', d);
    if (mid) { // pulled off while it is building further out, as the reflex does
        const far = skills.goToPosition(bot, px + 15, -35, pz, 1).catch(() => {}); await sleep(2500 + Math.random() * 1500); bot.interrupt_code = true; bot.pathfinder.setGoal(null); await Promise.race([far, sleep(3000)]); bot.interrupt_code = false;
    }
    const y0 = bot.entity.position.y; await Promise.race([skills.moveAway(bot, 5).catch(() => {}), sleep(12000)]); bot.pathfinder.setGoal(null); await sleep(800);
    bot.removeListener('death', d); total++; if (died) falls++;
    console.log(`${died ? 'FELL' : 'ok  '} ${name} | y ${y0.toFixed(0)} -> ${died ? 'dead' : bot.entity.position.y.toFixed(0)} hp ${bot.health.toFixed(0)}`);
    if (died) await sleep(2500);
}
if (process.argv.includes('--trace')) bot.on('path_update', r => console.log('    PATH', r.status, r.path.slice(0, 9).map(n => `${n.x},${n.y},${n.z}${n.toPlace?.length ? 'p' : ''}${n.toBreak?.length ? 'b' : ''}${n.parkour ? 'J' : ''}`).join(' ')));
// ore in a thin floor over a cave: it walked onto the ore, then mined it
let ore = 0;
for (let i = 0; i < Number(process.argv[3] || 4); i++) {
    const x = 1000 + i * 40, on = i > 1 && i < 4; await fresh(x, 'iron_pickaxe', 'cobblestone 32'); cmd('gamemode creative leader'); cmd(`fill ${x - 6} -36 -6 ${x + 6} -36 6 stone`); cmd(`setblock ${x + 3} -36 ${i % 2 ? 0 : 1} iron_ore`); await sleep(300);
    cmd(`tp leader ${x}.5 -35 0.5`); await sleep(400); cmd('gamemode survival leader'); await sleep(700);
    if (on) { cmd(`tp leader ${x + 3}.5 -35 ${i % 2 ? 0 : 1}.5`); await sleep(600); } // already standing on it
    let died = false; const d = () => { died = true; }; bot.once('death', d); bot.output = '';
    const tick = setInterval(() => { const p = bot.entity.position; if (process.argv.includes('--trace')) console.log('   ', p.x.toFixed(2), p.y.toFixed(2), p.z.toFixed(2), bot.entity.onGround, ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak'].filter(k => bot.getControlState(k)).join('+'), bot.pathfinder.goal?.constructor.name); }, 200);
    const told = []; const dig = bot.dig; bot.dig = async (b, ...r) => { const p = bot.entity.position; told.push(`dig ${b.name} ${b.position} from ${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}`); try { return await dig(b, ...r); } catch (e) { told.push(e.message); throw e; } };
    const job = skills.collectBlock(bot, 'iron_ore', 1).catch(e => { bot.output += e.message; });
    await Promise.race([job, sleep(25000)]); bot.interrupt_code = true; bot.pathfinder.setGoal(null); await Promise.race([job, sleep(8000)]); bot.interrupt_code = false; bot.dig = dig; await sleep(1500);
    cmd(`setblock ${x + 3} -36 ${i % 2 ? 0 : 1} stone`); clearInterval(tick);
    bot.removeListener('death', d); if (died) ore++;
    console.log(`${died ? 'FELL' : 'ok  '} ore in a thin floor${on ? ', standing on it' : ''} | hp ${bot.health.toFixed(0)} raw_iron ${count('raw_iron')} | ${told.slice(0, 4).join(' ; ')} | ${bot.output.trim().replace(/\n/g, ' / ').slice(0, 200)}`);
    if (died) await sleep(2500);
}
console.log(`fell mining ${ore}`);
console.log(`fell ${falls} of ${total}`);
bot.quit(); server.kill(); setTimeout(() => process.exit(0), 500);
