// Replay a stuck bot: copies the piece of the live world around it, puts a test bot there with the same items, runs one command and
// prints where it goes. No model, throwaway server, the live game is only read.
// Usage: node tests/replay.mjs <run folder> <bot#> "<skill call>" [seconds] [--at x,y,z] [--inv '{"oak_log":10}'] [--night] [--quiet]     e.g. "skills.moveAway(bot, 10)"
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [run, n, code, secs = '40'] = process.argv.slice(2);
const opt = k => { const i = process.argv.indexOf(k); return i < 0 ? null : process.argv[i + 1] ?? true; };
const state = JSON.parse(fs.readFileSync(path.join(run, `bot-${n}`, 'state.json'), 'utf8'));
const pos = opt('--at')?.split(',').map(Number) ?? state.pos;
if (opt('--inv')) { state.inv = JSON.parse(opt('--inv')); state.armor = []; }
const PORT = 55700 + Number(n), dir = path.join(ROOT, 'testserver', `replay-${n}`);
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.rmSync(dir, { recursive: true, force: true });
const sub = state.dim?.includes('nether') ? 'DIM-1/' : '';
for (const kind of ['region', 'entities']) {
    fs.mkdirSync(path.join(dir, 'world', sub, kind), { recursive: true });
    const rs = new Set([-100, 100].flatMap(dx => [-100, 100].map(dz => `r.${Math.floor((pos[0] + dx) / 512)}.${Math.floor((pos[2] + dz) / 512)}.mca`)));
    for (const r of rs) { const from = path.join(run, 'world-1', 'world', sub, kind, r); if (kind === 'region' && fs.existsSync(from)) fs.copyFileSync(from, path.join(dir, 'world', sub, kind, r)); }
}
fs.copyFileSync(path.join(run, 'world-1', 'world', 'level.dat'), path.join(dir, 'world', 'level.dat'));
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false', 'enforce-secure-profile=false',
    'spawn-monsters=false', 'spawn-animals=false', 'view-distance=6', 'simulation-distance=4', 'spawn-protection=0', 'allow-flight=true'].join('\n') + '\n');
const server = spawn(JAVA, ['-Xmx1500M', '-jar', path.join(ROOT, 'server', 'server.jar'), 'nogui'], { cwd: dir });
let slog = '';
server.stdout.on('data', d => { slog += d; });
const cmd = c => server.stdin.write(c + '\n');
while (!slog.includes('Done (')) await sleep(300);
process.chdir(path.join(ROOT, 'mindcraft'));
const settings = await import('../mindcraft/src/agent/settings.js');
settings.setSettings({ host: '127.0.0.1', port: PORT, auth: 'offline', minecraft_version: '1.21.6', blocked_actions: [] });
const mc = await import('../mindcraft/src/utils/mcdata.js');
const skills = await import('../mindcraft/src/agent/library/skills.js');
const world = await import('../mindcraft/src/agent/library/world.js');
const survival = await import('../mindcraft/src/agent/survival.js');
const Vec3 = (await import('../mindcraft/node_modules/vec3/index.js')).default;
await import('../mindcraft/src/agent/modes.js');
await import('../mindcraft/src/agent/agent.js');
const bot = mc.initBot('leader');
bot.output = ''; bot.modes = { isOn: () => false, pause() {}, unpause() {} };
await new Promise(r => bot.once('spawn', r));
for (const c of ['op leader', 'gamerule doDaylightCycle false', `time set ${process.argv.includes('--night') ? 14000 : 1000}`, 'gamerule keepInventory true', 'gamemode creative leader',
    `${sub ? 'execute in minecraft:the_nether run ' : ''}tp leader ${pos[0] + 0.5} ${pos[1]} ${pos[2] + 0.5}`]) cmd(c);
await sleep(3000); await bot.waitForChunksToLoad(); bot.autoEat.disable?.();
for (const [item, c] of Object.entries(state.inv || {})) cmd(`give leader ${item} ${c}`);
for (const piece of state.armor || []) { const slot = { helmet: 'head', chestplate: 'chest', leggings: 'legs', boots: 'feet' }[piece.split('_').at(-1)]; if (slot) cmd(`item replace entity leader armor.${slot} with ${piece}`); }
cmd('gamemode survival leader'); await sleep(1200);
const glyph = p => { const b = bot.blockAt(p); return !b ? '?' : b.name === 'water' ? (b.metadata === 0 ? 'W' : 'w') : b.name === 'lava' ? 'L' : b.boundingBox === 'block' ? '#' : /air/.test(b.name) ? '.' : ','; };
if (!process.argv.includes('--quiet')) for (let y = pos[1] + 6; y >= pos[1] - 3; y--) {
    console.log(`y ${y}`); for (let z = pos[2] - 8; z <= pos[2] + 8; z++) console.log('  ' + Array.from({ length: 25 }, (_, i) => (pos[0] - 12 + i === pos[0] && z === pos[2]) ? '@' : glyph(new Vec3(pos[0] - 12 + i, y, z))).join(''));
}
const t0 = Date.now(), log = m => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${m}`);
bot.on('path_update', r => log(`PATH ${r.status} ${r.path.length} steps, ${r.visitedNodes} seen: ${r.path.slice(0, 7).map(p => `${p.x},${p.y},${p.z}${p.toBreak.length ? ' dig' + p.toBreak.length : ''}${p.toPlace.length ? ' put' + p.toPlace.length : ''}`).join(' > ')}`));
bot.on('path_reset', r => log(`RESET ${r}`)); bot.on('death', () => log('DIED'));
const watch = setInterval(() => { const p = bot.entity.position; log(`at ${p.x.toFixed(1)},${p.y.toFixed(1)},${p.z.toFixed(1)} hp ${bot.health.toFixed(0)} water ${bot.entity.isInWater} air ${!survival.needsAir(bot)} dig ${bot.targetDigBlock?.name ?? '-'} keys ${['forward', 'jump', 'sprint', 'sneak'].filter(k => bot.getControlState(k)).join('+') || '-'}`); }, 2000);
const fn = new Function('bot', 'skills', 'world', 'survival', 'Vec3', `return (async () => ${code})();`);
await Promise.race([fn(bot, skills, world, survival, Vec3).then(r => log(`DONE ${JSON.stringify(r)}`), err => log(`THREW ${err?.stack || err?.message || JSON.stringify(err)}`)), sleep(Number(secs) * 1000)]);
clearInterval(watch); log('OUTPUT ' + bot.output.trim().replace(/\n/g, ' / '));
server.kill(); setTimeout(() => process.exit(0), 500);
