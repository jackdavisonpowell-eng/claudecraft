// Trapped without tools, blocked chest, hurt with food, full bags. No model, throwaway server.
// Usage: node tests/trap_test.mjs
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55978, dir = path.join(ROOT, 'testserver', 'trap');
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false',
    'enforce-secure-profile=false', 'level-type=minecraft\\:flat', 'spawn-monsters=false', 'spawn-animals=false', 'view-distance=4', 'spawn-protection=0'].join('\n') + '\n');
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
const bot = mc.initBot('trapped');
bot.output = '';
bot.modes = { isOn: () => false, pause() {}, unpause() {} };
await new Promise(r => bot.once('spawn', r));
await bot.waitForChunksToLoad();
bot.autoEat.disable?.();
let bad = 0;
const check = (name, ok, detail) => { if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} | ${String(detail).trim().replace(/\n/g, ' / ')}`); };

cmd('tp trapped 0.5 -60 0.5');
cmd('fill -2 -61 -2 2 -57 2 cobblestone hollow');
cmd('tp trapped 0.5 -60 0.5');
await sleep(2000);
const t = Date.now();
await Promise.race([skills.goToPosition(bot, 10, -60, 0, 1), sleep(90000)]);
check('escape a cobblestone box by hand', bot.entity.position.x > 7, `${((Date.now() - t) / 1000).toFixed(0)} s | ${bot.output}`);

bot.pathfinder.setGoal(null);
cmd('tp trapped 20.5 -60 0.5'); cmd('setblock 23 -60 0 chest'); cmd('setblock 23 -59 0 dirt');
cmd('item replace block 23 -60 0 container.0 with bread 5');
await sleep(1500);
bot.output = '';
let err = '';
await skills.viewChest(bot).catch(e => { err = e.message; });
check('open a chest with dirt on top', /5 bread/.test(bot.output), bot.output + err);

cmd('effect give trapped hunger 4 255'); await sleep(4500);
cmd('damage trapped 14'); cmd('give trapped beef 8'); await sleep(1000);
const h0 = bot.health, f0 = bot.food;
for (let i = 0; i < 6 && bot.food < 20; i++) { await survival.eatToHeal(bot); await sleep(300); }
await sleep(9000);
check('eat to heal', bot.health > h0, `health ${h0} -> ${bot.health}, hunger ${f0} -> ${bot.food}`);

const bag = () => { const inv = {}; for (const i of bot.inventory.items()) inv[i.name] = (inv[i.name] || 0) + i.count; return inv; };
const STUFF = ['diamond 3', 'iron_ingot 9', 'iron_pickaxe', 'wooden_pickaxe', 'wooden_pickaxe', 'stone_sword', 'iron_sword', 'iron_sword', 'cobblestone 200',
    'granite 30', 'dirt 40', 'oak_sapling 5', 'gravel 9', 'wildflowers 4', 'cooked_beef 6', 'oak_log 12', 'obsidian 4', 'flint_and_steel', 'bucket'];
// the old check looked half a second after the throw, before the game hands the items back: wait, and walk over the spot
const places = {
    'in the open': async () => { cmd('tp trapped 40.5 -60 0.5'); },
    'in a tunnel': async () => { cmd('fill 55 -63 -5 75 -50 5 stone'); cmd('fill 57 -60 0 73 -59 0 air'); cmd('tp trapped 65.3 -60 0.6'); },
    'in a one-block shaft': async () => { cmd('fill 85 -63 -5 95 -50 5 stone'); cmd('fill 90 -60 0 90 -55 0 air'); cmd('tp trapped 90.5 -60 0.5'); },
};
for (const [where, go] of Object.entries(places)) {
    bot.pathfinder.setGoal(null);
    cmd('clear trapped'); cmd('kill @e[type=item]');
    await go(); await sleep(1500);
    for (const g of STUFF) cmd(`give trapped ${g}`);
    await sleep(1500);
    const before = bot.inventory.emptySlotCount(), t0 = Date.now();
    const dropped = await survival.dropJunk(bot), took = Date.now() - t0;
    const p = bot.entity.position.clone();
    if (where !== 'in a one-block shaft') for (const dx of [2, -2, 0]) await Promise.race([skills.goToPosition(bot, p.x + dx, p.y, p.z, 0), sleep(6000)]);
    await sleep(5000);
    const inv = bag();
    const kept = inv.diamond === 3 && inv.iron_ingot === 9 && inv.iron_pickaxe === 1 && inv.iron_sword === 1 && inv.cobblestone <= 70 && inv.cooked_beef === 6
        && inv.oak_log === 12 && inv.obsidian === 4 && inv.flint_and_steel === 1 && inv.bucket === 1 && !inv.granite && !inv.wooden_pickaxe && !inv.gravel && !inv.stone_sword;
    check(`bury junk ${where}, and it stays gone`, kept && bot.inventory.emptySlotCount() > before && Math.abs(bot.entity.position.y - p.y) < 0.6,
        `${took} ms, free slots ${before} -> ${bot.inventory.emptySlotCount()}; buried ${dropped?.join(', ')}; kept ${JSON.stringify(inv)}`);
}
bot.quit();
server.kill();
console.log(bad ? `${bad} FAILED` : 'all passed');
process.exit(0);
