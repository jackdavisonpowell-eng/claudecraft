// After smelting, the bot's inventory must match the server's without logging in again. No model, throwaway server.
// Usage: node tests/smelt_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55974, dir = path.join(ROOT, 'testserver', 'smelt');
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
settings.setSettings({ host: '127.0.0.1', port: PORT, auth: 'offline', minecraft_version: '1.21.6', blocked_actions: [] });
const mc = await import('../mindcraft/src/utils/mcdata.js');
const skills = await import('../mindcraft/src/agent/library/skills.js');
const world = await import('../mindcraft/src/agent/library/world.js');
const bot = mc.initBot('smelty');
bot.output = '';
bot.modes = { isOn: () => false, pause() {}, unpause() {} };
let joins = 0;
bot.on('spawn', () => joins++);
await new Promise(r => bot.once('spawn', r));
await bot.waitForChunksToLoad();

// what the server says is in each slot: hotbar 0-8, pack 9-35
async function truth() {
    const from = slog.length;
    cmd('data get entity smelty Inventory');
    while (!/following entity data: [^\n]*\n/.test(slog.slice(from))) await sleep(50);
    const text = slog.slice(from).match(/following entity data: (.*)/)[1];
    const out = {};
    for (const [, body] of text.matchAll(/\{([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g)) {
        const slot = body.match(/Slot: (\d+)b/), id = body.match(/id: "minecraft:(\w+)"/), n = body.match(/count: (\d+)/);
        if (slot && id) out[slot[1]] = `${id[1]} x${n ? n[1] : 1}`;
    }
    return out;
}
function belief() {
    const out = {};
    for (let i = 9; i <= 44; i++) {
        const item = bot.inventory.slots[i];
        if (item) out[i >= 36 ? i - 36 : i] = `${item.name} x${item.count}`;
    }
    return out;
}
let bad = 0;
async function check(name, ok = true, wait = 600) {
    await sleep(wait); // the same half second the old restart waited
    const t = JSON.stringify(await truth()), b = JSON.stringify(belief());
    const pass = ok && t === b;
    if (!pass) bad++;
    console.log(`${pass ? 'PASS' : 'FAIL'} ${name} | ${bot.output.trim().replace(/\n/g, ' / ')}${t === b ? '' : `\n   server ${t}\n   bot    ${b}`}`);
    bot.output = '';
}
async function give(...items) {
    cmd('clear smelty');
    for (const i of items) cmd(`give smelty ${i}`);
    await sleep(1000);
    bot.output = '';
}
const smelt = (item, n) => skills.smeltItem(bot, item, n).catch(e => { bot.output += String(e); return false; });
const has = (item, n) => (world.getInventoryCounts(bot)[item] || 0) >= n;

await give('furnace', 'raw_iron 5', 'coal 4', 'cobblestone 30', 'stone_pickaxe', 'stick 4', 'crafting_table');
await check('smelt 3 iron, own furnace', await smelt('raw_iron', 3));
bot.output = '';
await skills.craftRecipe(bot, 'iron_pickaxe', 1).catch(e => { bot.output += String(e); });
await check('craft with that iron right away', has('iron_pickaxe', 1));
await check('smelt again, same session', await smelt('raw_iron', 2));
await give('furnace', 'beef 3', 'oak_log 6', 'cooked_beef 5', 'stone_pickaxe');
await check('cook beef on logs, onto a stack', await smelt('beef', 3) && has('cooked_beef', 8));
await give('furnace', 'raw_iron 4', 'coal 2', 'stone_pickaxe');
setTimeout(() => { bot.interrupt_code = true; }, 14000);
await smelt('raw_iron', 4);
bot.interrupt_code = false;
await check('smelting cut off halfway');
for (let i = 1; i <= 3; i++) {
    await give('furnace', 'raw_iron 1', 'coal 1', 'stone_pickaxe');
    await check(`quick check ${i}, 50 ms after`, await smelt('raw_iron', 1), 50);
}
cmd('tick rate 15'); // 66 ms a tick, like 20 bots on one server at night
await give('furnace', 'raw_iron 3', 'coal 2', 'stone_pickaxe');
await check('smelt 3 iron on a slow server', await smelt('raw_iron', 3));
cmd('tick rate 20');
console.log(`logins: ${joins}`);
bot.quit();
server.kill();
console.log(bad ? `${bad} FAILED` : 'all passed');
process.exit(bad ? 1 : 0);
