// Crafting with whatever wood the bot holds. No model, throwaway server.
// Usage: node tests/wood_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55972, dir = path.join(ROOT, 'testserver', 'wood');
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false',
    'enforce-secure-profile=false', 'level-type=minecraft\\:flat', 'spawn-monsters=false', 'view-distance=4'].join('\n') + '\n');
const server = spawn(JAVA, ['-Xmx1G', '-jar', path.join(ROOT, 'server', 'server.jar'), 'nogui'], { cwd: dir });
let slog = '';
server.stdout.on('data', d => { slog += d; });
const cmd = c => server.stdin.write(c + '\n');
while (!slog.includes('Done (')) await sleep(300);

process.chdir(path.join(ROOT, 'mindcraft'));
const settings = await import('../mindcraft/src/agent/settings.js');
const conf = { host: '127.0.0.1', port: PORT, auth: 'offline', minecraft_version: '1.21.6', blocked_actions: [] };
if (settings.setSettings) settings.setSettings(conf); else Object.assign(settings.default, conf);
const mc = await import('../mindcraft/src/utils/mcdata.js');
const skills = await import('../mindcraft/src/agent/library/skills.js');
const world = await import('../mindcraft/src/agent/library/world.js');
const bot = mc.initBot('woody');
bot.output = '';
bot.modes = { isOn: () => false, pause() {}, unpause() {} };
await new Promise(r => bot.once('spawn', r));
await bot.waitForChunksToLoad();
console.log('path search limit:', bot.pathfinder.thinkTimeout);

let bad = 0;
async function trial(name, give, item, want) {
    cmd('clear woody');
    for (const g of give) cmd(`give woody ${g}`);
    await sleep(1200);
    bot.output = '';
    let err = '';
    await skills.craftRecipe(bot, item, 1).catch(e => { err = String(e); });
    await sleep(400);
    const inv = world.getInventoryCounts(bot);
    const ok = want ? (inv[want] || 0) > 0 : bot.output.includes('Still missing');
    if (!ok) bad++;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name} | ${bot.output.trim().replace(/\n/g, ' / ')} ${err}`);
}
await trial('wooden pickaxe from birch logs', ['birch_log 3', 'crafting_table'], 'wooden_pickaxe', 'wooden_pickaxe');
await trial('iron pickaxe, no sticks', ['birch_log 1', 'iron_ingot 3', 'crafting_table'], 'iron_pickaxe', 'iron_pickaxe');
await trial('oak planks asked, birch held', ['birch_log 2'], 'oak_planks', 'birch_planks');
await trial('oak still works', ['oak_log 2'], 'oak_planks', 'oak_planks');
await trial('sticks from birch log', ['birch_log 1'], 'stick', 'stick');
await trial('honest message when short', ['birch_planks 1'], 'crafting_table', null);

bot.quit();
server.kill();
console.log(bad ? `${bad} not as expected` : 'all as expected');
process.exit(0);
