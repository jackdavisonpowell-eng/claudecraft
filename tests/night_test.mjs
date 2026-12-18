// Who may go outside at night. No server needed: node tests/night_test.mjs
import { fileURLToPath } from 'url';
import { createRequire } from 'module';
process.chdir(fileURLToPath(new URL('../mindcraft/', import.meta.url)));
const survival = await import('../mindcraft/src/agent/survival.js');
const reg = createRequire(new URL('../mindcraft/package.json', import.meta.url))('minecraft-data')('1.21.6');
const make = (health, items, time = 16000, food = 15) => ({ health, food, registry: reg, time: { timeOfDay: time, isDay: time < 13000 }, game: { dimension: 'overworld' },
    entity: { position: { x: 0, y: 64, z: 0 } }, entities: {},
    inventory: { slots: [], items: () => items.map(name => ({ name, count: 1, type: reg.itemsByName[name].id, attackDamage: 1 })) } });
let bad = 0;
const is = (name, got, want) => { if (got !== want) bad++; console.log(`${got === want ? 'PASS' : 'FAIL'} ${name}: ${got}`); };
is('diamond sword, no armor, 14 health, locked in', survival.nightLocked(make(14, ['diamond_sword', 'blaze_powder', 'ender_pearl'])), false);
is('stone sword, 20 health, locked in', survival.nightLocked(make(20, ['stone_sword', 'stone_pickaxe'])), false);
is('stone sword, 8 health, locked in', survival.nightLocked(make(8, ['stone_sword', 'stone_pickaxe'])), true);
is('pickaxe only, locked in', survival.nightLocked(make(20, ['stone_pickaxe'])), true);
is('pickaxe only, by day, locked in', survival.nightLocked(make(20, ['stone_pickaxe'], 6000)), false);
is('hungry, no food: can heal', survival.canHeal(make(8, ['rotten_flesh'])), false);
is('hungry, with pork: can heal', survival.canHeal(make(8, ['cooked_porkchop'])), true);
console.log(bad ? `${bad} failed` : 'all passed');
process.exit(bad ? 1 : 0);
