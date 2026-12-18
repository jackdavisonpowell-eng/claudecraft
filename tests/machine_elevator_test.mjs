// Proves the elevator in a real world: a survival mineflayer player walks in at the ground floor, rides by button to every floor and back, uses the UP and DOWN
// plates, takes a villager along and leaves another one standing outside, walks out of the top door and back. Three towers (5 floors, 8 floors with the lowest storey, 2 floors),
// each inside a stone shell with only the doors open, so it also shows the lift keeps working walled in.
// Usage: runtime/node/node.exe tests/machine_elevator_test.mjs   (starts and closes the world "arcadetest" on port 55976; ATTACH=1 uses one that is already up)
import { openWorld, sleep, Vec3 } from './machine_kit.mjs';
import { elevator } from '../mindcraft/src/agent/building/machines/elevator.js';

const k = openWorld(), Y = 150, Z = 200;
let bot;
async function until(f, ms, step = 40) { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await sleep(step); } return false; }
const vil = async (tag) => { const t = await k.ask(`data get entity @e[tag=${tag},limit=1] Pos`); const m = t.match(/\[(-?[\d.]+)d, (-?[\d.]+)d, (-?[\d.]+)d\]/); return m ? m.slice(1).map(Number) : null; };

async function tower(opts, X, full) {
    const m = elevator(opts), [w, h, d] = m.size, { floors: F, storey: S, cab: [cx] } = m.ports, tag = `${F}x${S}`;
    console.log(`-- tower ${tag}: size ${w}x${h}x${d}, ${m.cells.length} blocks, ${m.cells.filter(c => /command_block/.test(c.state)).length} command blocks`);
    k.check(m.cells.every(c => c.x >= 0 && c.y >= 0 && c.z >= 0 && c.x < w && c.y < h && c.z < d), `${tag}: every block lies inside the size box`);
    await k.send(`forceload add ${X - 8} ${Z - 8} ${X + 16} ${Z + 16}`); await sleep(3000);
    await k.send(`fill ${X - 3} ${Y - 2} ${Z - 3} ${X + w + 3} ${Y + h + 3} ${Z + d + 8} air`); await sleep(800);
    await k.place(m, X, Y, Z);
    await k.shell(m, X, Y, Z, Array.from({ length: F }, (_, i) => [cx - 1, i * S + 1, d, cx + 1, i * S + 3, d]));
    for (let i = 0; i < F; i++) await k.send(`fill ${X + cx - 2} ${Y + i * S} ${Z + d} ${X + cx + 2} ${Y + i * S} ${Z + d + 3} minecraft:stone`);     // the street at every floor
    await sleep(1500);
    const floorY = f => Y + f * S + 1;
    const here = () => bot.entity.position;
    const inCab = () => { const p = here(); return p.x > X + 1 && p.x < X + w - 1 && p.z > Z + 2 && p.z < Z + 5; };
    // in at the ground floor
    await k.send(`tp rider ${X + cx + 0.5} ${floorY(0)} ${Z + d + 2.5} 180 0`); await sleep(2000);
    await k.walk(bot, X + cx + 0.5, Z + 3.5);
    k.check(inCab() && Math.abs(here().y - floorY(0)) < 0.3, `${tag}: walked in through the south door to the cabin (${here().x.toFixed(1)}, ${here().y.toFixed(1)}, ${here().z.toFixed(1)})`);
    const press = c => k.press(bot, [X + c[0], Y + c[1], Z + c[2]]);
    const ride = async (cur, to, how = 'button') => {
        const t0 = Date.now(), hp = bot.health;
        if (how === 'button') await press([m.ports.buttons[to][0], cur * S + 2, 2]);
        const ok = await until(() => Math.abs(here().y - floorY(to)) < 0.3 && inCab(), 4000);
        await sleep(500);
        const good = ok && Math.abs(here().y - floorY(to)) < 0.3 && inCab() && bot.entity.onGround && bot.health >= hp;
        k.check(good, `${tag}: floor ${cur + 1} to ${to + 1} by ${how} in ${Date.now() - t0 - 500}ms, standing on the floor in the cabin, health ${bot.health}`);
        return good;
    };
    let cur = 0;
    for (let f = 1; f < F; f++) { if (!await ride(cur, f)) return; cur = f; }                       // up through every floor
    for (let f = F - 2; f >= 0; f--) { if (!await ride(cur, f)) return; cur = f; }                   // and down again
    if (!full) return;
    // plates: UP from the ground floor, then DOWN
    await k.walk(bot, X + 1.5, Z + 4.5, 5000, () => here().y > floorY(0) + 1); const up = await until(() => Math.abs(here().y - floorY(1)) < 0.3 && inCab(), 3000);
    k.check(up, `${tag}: stepping on the UP plate takes the player to floor 2 (y ${here().y.toFixed(1)}, wanted ${floorY(1)})`);
    await sleep(600); await k.walk(bot, X + m.ports.down[0] + 0.5, Z + 4.5, 5000, () => here().y < floorY(1) - 1);
    k.check(up && await until(() => Math.abs(here().y - floorY(0)) < 0.3 && inCab(), 3000), `${tag}: stepping on the DOWN plate takes the player back to floor 1 (y ${here().y.toFixed(1)})`);
    await sleep(600); await k.walk(bot, X + cx + 0.5, Z + 3.5);
    // a villager rides along, another one stays on the street
    await k.send(`summon villager ${X + cx + 1.5} ${floorY(0)} ${Z + 3.5} {NoAI:1b,Invulnerable:1b,Tags:["inn"]}`, `summon villager ${X + cx + 0.5} ${floorY(0)} ${Z + d + 1.5} {NoAI:1b,Invulnerable:1b,Tags:["out"]}`); await sleep(800);
    await ride(0, 2); const a = await vil('inn'), b = await vil('out');
    k.check(a && Math.abs(a[1] - floorY(2)) < 0.3, `${tag}: the villager in the cabin rode to floor 3 (y ${a && a[1].toFixed(1)}, wanted ${floorY(2)})`);
    k.check(b && Math.abs(b[1] - floorY(0)) < 0.3, `${tag}: the villager on the street stayed on floor 1 (y ${b && b[1].toFixed(1)})`);
    await ride(2, F - 1);
    // out of the top door and back
    await k.walk(bot, X + cx + 0.5, Z + d + 1.5);
    k.check(Math.abs(here().y - floorY(F - 1)) < 0.3 && here().z > Z + d, `${tag}: walked out of the top door onto the street of floor ${F} (z ${(here().z - Z).toFixed(1)})`);
    await k.walk(bot, X + cx + 0.5, Z + 3.5); k.check(inCab(), `${tag}: and back into the cabin`);
    await ride(F - 1, 0);
    await k.send('kill @e[type=villager,tag=inn]', 'kill @e[type=villager,tag=out]');
}

try {
    await k.start();
    bot = await k.bot('rider', 'survival');
    await k.send('gamerule commandBlockOutput false');                                                // the world owner does this, the machine does not
    await tower({ floors: 5, storey: 5 }, 200, true);
    await tower({ floors: 8, storey: 4 }, 230, false);
    await tower({ floors: 2, storey: 6 }, 260, false);
} catch (e) { console.log('ERROR', e.stack || e.message); k.fails++; }
finally { await k.close(); }
