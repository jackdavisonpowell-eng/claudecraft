// A stop request while the bot is standing still must not cancel its next walk. No model, throwaway server.
// Usage: node tests/stop_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55973, dir = path.join(ROOT, 'testserver', 'stop');
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false',
    'enforce-secure-profile=false', 'level-type=minecraft\\:flat', 'spawn-monsters=false', 'view-distance=4'].join('\n') + '\n');
const server = spawn(JAVA, ['-Xmx1G', '-jar', path.join(ROOT, 'server', 'server.jar'), 'nogui'], { cwd: dir });
let slog = '';
server.stdout.on('data', d => { slog += d; });
while (!slog.includes('Done (')) await sleep(300);

process.chdir(path.join(ROOT, 'mindcraft'));
const settings = await import('../mindcraft/src/agent/settings.js');
settings.setSettings({ host: '127.0.0.1', port: PORT, auth: 'offline', minecraft_version: '1.21.6', blocked_actions: [] });
const mc = await import('../mindcraft/src/utils/mcdata.js');
const pf = (await import('../mindcraft/node_modules/mineflayer-pathfinder/index.js')).default;
const bot = mc.initBot('stopper');
await new Promise(r => bot.once('spawn', r));
await bot.waitForChunksToLoad();
await sleep(1000);

let bad = 0;
const check = (name, ok, detail) => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: ${detail}`); };
const walk = (dx, dz) => {
    const p = bot.entity.position;
    return bot.pathfinder.goto(new pf.goals.GoalNear(p.x + dx, p.y, p.z + dz, 1)).then(() => 'arrived', e => e.name);
};
bot.pathfinder.setMovements(new pf.Movements(bot));
check('plain walk', await walk(6, 0) === 'arrived', 'baseline');
bot.pathfinder.stop(); // what the idle handler and every interrupt do
await sleep(1000);
const r = await walk(6, 0);
check('walk after a stop while idle', r === 'arrived', r);
const r2 = walk(25, 0);
await sleep(600);
const t = Date.now();
bot.pathfinder.stop();
const name = await Promise.race([r2, sleep(5000).then(() => 'never stopped')]);
check('stop during a walk', name !== 'arrived' && name !== 'never stopped', `${name} after ${Date.now() - t} ms`);
const r3 = await walk(0, 6);
check('walk after that stop', r3 === 'arrived', r3);
bot.quit();
server.kill();
console.log(bad ? `${bad} FAILED` : 'all passed');
process.exit(0);
