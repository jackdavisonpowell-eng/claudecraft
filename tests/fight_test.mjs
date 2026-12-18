// Losing fights: does the bot live through them? No model, throwaway server. Compare versions by swapping survival.js.
// Usage: node tests/fight_test.mjs [rounds]
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { JAVA } from '../swarm/platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 55981, dir = path.join(ROOT, 'testserver', 'fight');
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false',
    'enforce-secure-profile=false', 'level-type=minecraft\\:flat', 'difficulty=normal', 'spawn-monsters=true', 'spawn-animals=false', 'view-distance=4', 'spawn-protection=0'].join('\n') + '\n');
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

const go = async (x, y, z, d = 2, ms = 40000) => { const t = Date.now(); bot.output = ''; await Promise.race([skills.goToPosition(bot, x, y, z, d).catch(e => { bot.output += 'THROWS ' + e.message; }), sleep(ms)]); bot.pathfinder.setGoal(null); return secs(t); };
const where = () => `at ${bot.entity.position.x.toFixed(1)}, ${bot.entity.position.y.toFixed(1)}, ${bot.entity.position.z.toFixed(1)} | ${bot.output}`;
let took;

const world = await import('../mindcraft/src/agent/library/world.js');
cmd('time set 18000'); cmd('gamerule doMobSpawning false'); cmd('gamerule doImmediateRespawn true');
const iron = () => { for (const [slot, piece] of [['head', 'helmet'], ['chest', 'chestplate'], ['legs', 'leggings'], ['feet', 'boots']]) cmd(`item replace entity leader armor.${slot} with iron_${piece}`); };
const scenes = process.argv.includes('--dungeon') ? {
    'iron and sword, dungeon of 3 zombies and a skeleton': { hp: 20, armor: true, sword: 'iron_sword', mobs: [['zombie', 5, 2], ['zombie', 5, -2], ['zombie', 6, 0], ['skeleton', 9, 0]] },
    'stone sword, no armor, 2 zombies': { hp: 16, armor: false, sword: 'stone_sword', mobs: [['zombie', 6, 2], ['zombie', 6, -2]] },
    'iron and sword, 2 spiders and a zombie': { hp: 14, armor: true, sword: 'iron_sword', mobs: [['spider', 6, 2], ['spider', 6, -2], ['zombie', 7, 0]] },
} : process.argv.includes('--spawner') ? { // a running zombie spawner in a closed room
    'iron, iron sword, spawner': { hp: 20, armor: true, sword: 'iron_sword', cage: true, mobs: [['zombie', 3, 2], ['zombie', 3, -2]] },
    'helmet only, diamond sword, spawner': { hp: 18, armor: 'helmet', sword: 'diamond_sword', cage: true, mobs: [['zombie', 3, 2], ['zombie', 3, -2]] },
} : process.argv.includes('--duel') ? { // Jack: with an iron sword and a shield he would rarely die to normal mobs
    'iron sword and shield, no armor, 1 zombie': { hp: 20, armor: false, sword: 'iron_sword', shield: true, mobs: [['zombie', 6, 0]] },
    'iron sword and shield, no armor, 3 zombies': { hp: 20, armor: false, sword: 'iron_sword', shield: true, mobs: [['zombie', 6, 2], ['zombie', 6, -2], ['zombie', 7, 0]] },
    'iron sword and shield, iron armor, 5 zombies': { hp: 20, armor: true, sword: 'iron_sword', shield: true, mobs: [['zombie', 6, 2], ['zombie', 6, -2], ['zombie', 7, 0], ['zombie', 8, 2], ['zombie', 8, -2]] },
    'iron sword and shield, no armor, zombie and spider': { hp: 20, armor: false, sword: 'iron_sword', shield: true, mobs: [['zombie', 6, 2], ['spider', 7, -2]] },
    'iron sword and shield, no armor, skeleton and zombie': { hp: 20, armor: false, sword: 'iron_sword', shield: true, mobs: [['skeleton', 10, 2], ['zombie', 6, -2]] },
} : process.argv.includes('--tunnel') ? { // a mine shaft two high, no room to step around, a dead end behind
    'tunnel, sword and shield, no armor, 2 zombies': { hp: 20, armor: false, sword: 'iron_sword', shield: true, tunnel: 0, mobs: [['zombie', 5, 0], ['zombie', 7, 0]] },
    'tunnel, sword and shield, iron armor, 3 zombies': { hp: 14, armor: true, sword: 'iron_sword', shield: true, tunnel: 0, mobs: [['zombie', 5, 0], ['zombie', 6, 0], ['zombie', 7, 0]] },
    'cave 3 wide, stone sword, no armor, zombie and skeleton': { hp: 20, armor: false, sword: 'stone_sword', tunnel: 1, shield: false, mobs: [['zombie', 5, 1], ['skeleton', 8, -1]] },
} : process.argv.includes('--bare') ? { // nothing to wall in with and too hungry to heal, the way solo_3 died on 2026-12-12 with a diamond sword in hand
    '3 pieces of iron, diamond sword, 1 zombie': { hp: 9, armor: true, sword: 'diamond_sword', bare: true, mobs: [['zombie', 5, 0]] },
    'the same, zombie and spider': { hp: 10, armor: true, sword: 'diamond_sword', bare: true, mobs: [['zombie', 5, 2], ['spider', 7, -2]] },
    'the same at 4 health, 1 zombie': { hp: 4, armor: true, sword: 'diamond_sword', bare: true, mobs: [['zombie', 5, 0]] },
    'stone sword, no armor, 2 zombies': { hp: 9, armor: false, sword: 'stone_sword', bare: true, mobs: [['zombie', 6, 2], ['zombie', 6, -2]] },
} : process.argv.includes('--creeper') ? { // scout, 2026-12-13: full iron, sword and 17 health, dead in 15 seconds with a creeper in the pack
    'iron, sword and shield, creeper and 2 zombies': { hp: 17, armor: true, sword: 'iron_sword', shield: true, mobs: [['creeper', 5, 0], ['zombie', 6, 3], ['zombie', 6, -3]] },
    'iron, sword and shield, hurt, creeper and a zombie': { hp: 8, armor: true, sword: 'iron_sword', shield: true, mobs: [['creeper', 4, 0], ['zombie', 5, 3]] },
    'iron, sword and shield, 2 creepers': { hp: 17, armor: true, sword: 'iron_sword', shield: true, mobs: [['creeper', 4, 2], ['creeper', 5, -2]] },
} : process.argv.includes('--shield') ? {
    'iron, sword and shield, 2 skeletons': { hp: 20, armor: true, sword: 'iron_sword', shield: true, mobs: [['skeleton', 12, 3], ['skeleton', 13, -3]] },
    'sword and shield, no armor, 1 skeleton': { hp: 20, armor: false, sword: 'stone_sword', shield: true, mobs: [['skeleton', 12, 0]] },
    'iron, sword and shield, skeleton and 2 zombies': { hp: 20, armor: true, sword: 'iron_sword', shield: true, mobs: [['skeleton', 12, 0], ['zombie', 7, 2], ['zombie', 7, -2]] },
} : {
    'half dead in iron, 2 skeletons': { hp: 8, armor: true, sword: 'iron_sword', mobs: [['skeleton', 9, 2], ['skeleton', 8, -4]] },
    'half dead in iron, enderman': { hp: 9, armor: true, sword: 'iron_sword', mobs: [['enderman', 2, 0]], poke: true },
    'no gear, 2 zombies and a spider': { hp: 12, armor: false, sword: null, mobs: [['zombie', 6, 2], ['zombie', 5, -3], ['spider', 7, 0]] },
    'half dead in iron, 3 zombies and a skeleton': { hp: 9, armor: true, sword: 'iron_sword', mobs: [['zombie', 5, 2], ['zombie', 5, -2], ['zombie', 6, 0], ['skeleton', 9, 0]] },
};
let lived = 0, total = 0;
for (let round = 0; round < Number(process.argv[2] || 2); round++) for (const [name, s] of Object.entries(scenes)) {
    cmd('difficulty peaceful'); await sleep(700); cmd('difficulty normal');
    const x = 100 + total * 60; cmd('gamemode creative leader');
    await fresh(x, ...(s.bare ? [] : ['cobblestone 64', 'cooked_beef 8']), ...(s.sword ? [s.sword] : [])); cmd('item replace entity leader armor.head with air'); if (s.armor) iron(); else for (const a of ['chest', 'legs', 'feet']) cmd(`item replace entity leader armor.${a} with air`);
    cmd(`item replace entity leader weapon.offhand with ${s.shield ? 'shield' : 'air'}`);
    cmd('gamemode survival leader'); cmd('effect give leader instant_health 1 4'); await sleep(900); if (s.bare) { cmd('effect give leader hunger 4 120'); await sleep(4200); } cmd(`damage leader ${20 - s.hp} out_of_world`); await sleep(600);
    let died = false; const onDeath = () => { died = true; }; bot.once('death', onDeath);
    const from = bot.health; let low = from, taken = 0, hp = from; const count2 = () => { if (bot.health < hp) taken += hp - bot.health; hp = bot.health; }; bot.on('health', count2); const left = () => Object.values(bot.entities).filter(e => s.mobs.some(m => m[0] === e.name)).length;
    if (s.armor === 'helmet') for (const a of ['chest', 'legs', 'feet']) cmd(`item replace entity leader armor.${a} with air`);
    if (s.tunnel !== undefined) { cmd(`fill ${x - 4} -61 -4 ${x + 14} -56 4 stone`); cmd(`fill ${x - 2} -60 ${-s.tunnel} ${x + 12} -59 ${s.tunnel} air`); }
    if (s.cage) { cmd('give leader stone_pickaxe'); cmd(`fill ${x - 4} -61 -5 ${x + 8} -55 5 cobblestone hollow`); cmd(`setblock ${x + 4} -60 0 spawner{SpawnData:{entity:{id:"minecraft:zombie"}},Delay:40,MinSpawnDelay:200,MaxSpawnDelay:800} replace`); cmd('gamerule doMobSpawning true'); }
    for (const [mob, dx, dz] of s.mobs) cmd(`summon ${mob} ${x + dx} -60 ${dz}${mob === 'zombie' ? ' {IsBaby:0b}' : ''}`);
    await sleep(700);
    if (s.poke) { const e = bot.nearestEntity(e => e.name === 'enderman'); if (e) { await bot.lookAt(e.position.offset(0, 1.5, 0), true); bot.attack(e); } }
    const t = Date.now(); let lastHurt = 0; const hurt = () => { if (bot.health < low) { lastHurt = Date.now(); low = bot.health; } }; bot.on('health', hurt);
    while (Date.now() - t < 45000 && !died) { // the reflexes, as modes.js runs them
        const mob = world.getNearestEntityWhere(bot, e => mc.isThreat(e, bot), 8);
        if (Date.now() - lastHurt < 3000 && bot.health < 5) { if (survival.canWin?.(bot) && await survival.fight(bot) === 'won') continue; if (!(survival.holeUp && await survival.holeUp(bot, 30000))) await survival.flee(bot, 16); }
        else if (mob && await world.isClearPath(bot, mob)) await survival.fight(bot, 8);
        else if (survival.eatToHeal) await survival.eatToHeal(bot);
        if ((s.shield || process.argv.includes('--dungeon') || s.bare || s.cage || s.tunnel !== undefined) && Date.now() - t > (s.cage ? 30000 : 3000) && !left()) break;
        await sleep(200);
    }
    bot.removeListener('death', onDeath); bot.removeListener('health', hurt); bot.removeListener('health', count2); total++; if (!died) lived++;
    console.log(`${died ? 'DIED ' : 'LIVED'} ${name} | from ${from.toFixed(0)} health, lowest ${low.toFixed(1)}, now ${bot.health.toFixed(0)}, damage taken ${taken.toFixed(1)}, mobs left ${left()}, ${secs(t)}`);
    if (died) await sleep(3000);
}
console.log(`lived ${lived} of ${total}`);
bot.quit(); server.kill(); setTimeout(() => process.exit(0), 500);
