// Eating with a shield the server still thinks is up, and digging with enchanted gear. Usage: node tests/eat_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55983, dir = path.join(ROOT, 'testserver', 'eat');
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


const hungry = async () => { cmd('effect give leader hunger 12 250'); for (let i = 0; i < 80 && bot.food > 8; i++) await sleep(250); cmd('effect clear leader'); await sleep(500); };
const eat = async food => { const f = bot.food, n = count(food); let err = ''; bot.output = ''; try { await skills.consume(bot, food); } catch (e) { err = e.message; } await sleep(300); return { ok: bot.food > f && count(food) < n, detail: `food ${f} -> ${bot.food}, ${food} ${n} -> ${count(food)} | ${err || bot.output}` }; };
cmd('give leader bread 1'); await hungry();

await fresh(20, 'chicken 4'); let r = await eat('chicken'); check('eats raw chicken', r.ok, r.detail);
await hungry(); await fresh(20, 'chicken 4', 'shield');
await bot.equip(bot.inventory.items().find(i => i.name === 'shield'), 'off-hand'); bot.activateItem(true); await sleep(600);
r = await eat('chicken'); check('eats with the shield left up', r.ok, r.detail);
await hungry(); await fresh(20, 'chicken 4'); const two = await Promise.allSettled([skills.consume(bot, 'chicken'), skills.consume(bot, 'chicken')]); await sleep(300);
check('two reflexes eat at once', two.every(x => x.status === 'fulfilled') && count('chicken') < 4, two.map(x => x.reason?.message ?? 'ok').join(' / ') + `, chicken ${count('chicken')}`);

// the server decides when a block is gone: too short a guess and it comes back, too long and the bot wastes time
const digs = async (name, item, block, most, extra = []) => {
    await fresh(60); for (const c of extra) cmd(c); if (item) cmd(`give leader ${item}`); cmd(`setblock 62 -60 0 ${block}`); await sleep(1200);
    if (bot.inventory.items()[0]) await bot.equip(bot.inventory.items()[0], 'hand');
    const t = Date.now(); let err = ''; try { await bot.dig(bot.blockAt(bot.entity.position.clone().set(62, -60, 0))); } catch (e) { err = e.message; }
    const ms = Date.now() - t; await sleep(700); const left = bot.blockAt(bot.entity.position.clone().set(62, -60, 0)).name;
    check(name, !err && left === 'air' && ms < most, `${ms} ms, block now ${left} ${err}`);
};
await digs('digs with a plain iron pickaxe', 'iron_pickaxe', 'obsidian', 999999);
await digs('digs with an enchanted pickaxe', 'diamond_pickaxe[enchantments={efficiency:5,unbreaking:3}]', 'obsidian', 4000);
await digs('digs with an enchanted helmet on', 'iron_pickaxe', 'stone', 1500, ['item replace entity leader armor.head with iron_helmet[enchantments={aqua_affinity:1,protection:3}]']);
await digs('digs with an enchanted sword in hand', 'iron_sword[enchantments={sharpness:2}]', 'dirt', 3000);
console.log(bad ? `${bad} failed` : 'all passed');
bot.quit(); server.kill(); setTimeout(() => process.exit(bad ? 1 : 0), 500);
