// Proves the arcade in a real world: a mineflayer player walks in the door and plays WHACK, LIGHTS OUT and SIMON, each to a win, to a loss, and to a win again
// after START (the reset). The hall stands inside a stone shell, so it also shows it keeps working when walled in. Prints the numbers.
// Usage: runtime/node/node.exe tests/machine_arcade_test.mjs   (starts and closes the world "arcadetest" on port 55976; ATTACH=1 uses one that is already up; GAMES=whack,simon picks)
import { openWorld, sleep, Vec3 } from './machine_kit.mjs';
import { arcade } from '../mindcraft/src/agent/building/machines/arcade.js';

const k = openWorld(), X = 200, Y = 150, Z = 200, m = arcade({ id: 'tst' }), [w, h, d] = m.size;
const only = (process.env.GAMES || 'whack,lights,simon').split(',');
const W = c => [X + c[0], Y + c[1], Z + c[2]];
let bot;
const lit = c => { const b = bot.blockAt(new Vec3(...W(c))); return !!b && b.name === 'redstone_lamp' && b.getProperties().lit === true; };
// walk up to a button first when it is out of reach (a player would), then press it
const press = async c => {
    const p = bot.entity.position, bx = X + c[0] + 0.5, bz = Z + c[2] + 0.5;
    if (Math.hypot(p.x - bx, p.z - bz) > 5.3) { const dx = X + 12.5 - bx, dz = Z + 10.5 - bz, ax = Math.abs(dx) > Math.abs(dz) ? [Math.sign(dx), 0] : [0, Math.sign(dz)]; await k.walk(bot, bx + ax[0] * 2.5, bz + ax[1] * 2.5); }
    await k.press(bot, W(c));
};
const sign = async c => (await k.data(...W(c), 'front_text.messages')).replace(/"/g, '');
const goto = async g => { await k.walk(bot, X + g.stand[0] + 0.5, Z + g.stand[2] + 0.5); await bot.look(0, 0, true); };
async function until(f, ms, step = 30) { const t = Date.now(); while (Date.now() - t < ms) { const v = await f(); if (v) return v; await sleep(step); } return null; }

const watch = g => { const t0 = Date.now(), bs = g.buttons.map(c => W(c).join()); bot.on('blockUpdate', (o, n) => { const key = [n.position.x, n.position.y, n.position.z].join(); const i = bs.indexOf(key); if (i >= 0) console.log(`     ${Date.now() - t0}ms button ${i + 1} ${n.name} powered=${n.getProperties().powered}`); }); };
// ---------- WHACK
async function whack(g, mode) {
    await press(g.start); await sleep(500);
    const st = await sign(g.status); k.check(/PLAYING/.test(st), `WHACK after START the sign says PLAYING (${st})`);
    const t0 = Date.now(); let presses = 0, over = null;
    while (Date.now() - t0 < 90000) {
        if (lit(g.win)) { over = 'win'; break; } if (lit(g.lose)) { over = 'lose'; break; }
        const i = g.lamps.findIndex(lit);
        if (i >= 0) {
            await press(g.buttons[mode === 'win' ? i : (i + 1) % 5]); presses++;
            const tp = Date.now(); await until(() => !lit(g.lamps[i]), 1500, 20);
            if (process.env.DEBUG) console.log(`   lamp ${i + 1} lit, pressed button ${mode === 'win' ? i + 1 : (i + 1) % 5 + 1}, lamp off after ${Date.now() - tp}ms, bar ${g.bar.filter(lit).length}`);
        } else await sleep(20);
    }
    await sleep(700);
    const bars = g.bar.filter(lit).length, s = await sign(g.status);
    console.log(`  whack ${mode}: ${presses} presses, ${bars} bar lamps, ${((Date.now() - t0) / 1000).toFixed(1)}s, sign ${s}`);
    return { over, bars, s, presses };
}
// ---------- LIGHTS OUT
const NEAR = Array.from({ length: 9 }, (_, i) => { const x = i % 3, y = Math.floor(i / 3); return [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].map(([a, b]) => [x + a, y + b]).filter(([a, b]) => a >= 0 && a < 3 && b >= 0 && b < 3).map(([a, b]) => b * 3 + a); });
const solve = state => { let best = null; for (let mask = 0; mask < 512; mask++) { const s = state.slice(); for (let i = 0; i < 9; i++) if (mask >> i & 1) for (const j of NEAR[i]) s[j] = !s[j]; if (s.every(v => !v)) { const n = mask.toString(2).replace(/0/g, '').length; if (!best || n < best.n) best = { mask, n }; } } return best; };
async function lights(g, mode) {
    if (process.env.DEBUG && mode === 'lose') watch(g);
    await press(g.start); await sleep(1500);
    const st = await sign(g.status); k.check(/PLAYING/.test(st), `LIGHTS OUT after START the sign says PLAYING (${st})`);
    const state = g.lamps.map(lit), sol = solve(state);
    console.log(`  lights ${mode}: puzzle ${state.map(v => (v ? 'X' : '.')).join('')}, best solution ${sol && sol.n} moves`);
    if (mode === 'win') {
        for (let i = 0; i < 9; i++) if (sol.mask >> i & 1) { await press(g.buttons[i]); await sleep(350); }
    } else {
        // twelve presses of one button that is not the whole solution: it ends where it began, still unsolved
        let c = 0; for (; c < 9; c++) { const s = state.slice(); for (const j of NEAR[c]) s[j] = !s[j]; if (s.some(v => v)) break; }
        for (let n = 0; n < 12; n++) { await press(g.buttons[c]); await sleep(350); if (process.env.DEBUG) console.log(`   press ${n + 1}: mv ${await k.score('#mv', 'arltst')} st ${await k.score('#st', 'arltst')}`); }
    }
    await sleep(800);
    return { puzzle: state, sol, win: lit(g.win), lose: lit(g.lose), left: g.lamps.filter(lit).length, s: await sign(g.status) };
}
// ---------- SIMON
async function simon(g, mode) {
    if (process.env.DEBUG) watch(g);
    await press(g.start); await sleep(500);
    const st = await sign(g.status); k.check(/PLAYING|watch/.test(st), `SIMON after START the sign says what to do (${st})`);
    const seq = []; let rounds = 0;
    for (let level = 1; level <= 5; level++) {
        // watch: count the rising edges of the pads until `level` have flashed
        const seen = []; let prev = -1; const t0 = Date.now();
        while (seen.length < level && Date.now() - t0 < 30000) {
            const i = g.lamps.findIndex(lit);
            if (i >= 0 && prev < 0) seen.push(i); prev = i; await sleep(15);
        }
        k.check(seen.length === level, `SIMON round ${level}: saw ${seen.length} flashes (${seen.map(i => i + 1).join('')})`);
        if (level > 1 && seq.slice(0, level - 1).join() !== seen.slice(0, level - 1).join()) k.check(false, 'SIMON the pattern keeps its start from round to round');
        seq.length = 0; seq.push(...seen);
        await until(() => !g.lamps.some(lit), 3000, 20); await sleep(200);
        if (mode === 'lose') { await press(g.buttons[(seen[0] + 1) % 4]); break; }
        for (const i of seen) { await press(g.buttons[i]); await sleep(450); if (process.env.DEBUG && level === 2 && i === seen[0]) console.log(`   pressed pad ${i + 1}: cmdpowered ${await k.data(...W(g.buttons[i]).map((v, a) => (a === 0 ? v + 2 : v)), 'powered')} st ${await k.score('#st', 'arstst')} lvl ${await k.score('#lvl', 'arstst')} idx ${await k.score('#idx', 'arstst')} ok ${await k.score('#ok', 'arstst')} p ${await k.score('#p', 'arstst')}`); }
        rounds = level;
        if (level === 5) break;
        await until(() => !g.lamps.some(lit), 3000, 20);
    }
    await sleep(1200);
    return { win: lit(g.win), lose: lit(g.lose), bars: g.bar.filter(lit).length, rounds, s: await sign(g.status) };
}

try {
    await k.start();
    bot = await k.bot('player', 'survival');
    let actionbars = 0; bot._client.on('action_bar', () => actionbars++);
    console.log(`arcade ${w}x${h}x${d}, ${m.cells.length} blocks, ${m.cells.filter(c => /command_block/.test(c.state)).length} command blocks`);
    await k.send(`forceload add ${X - 16} ${Z - 16} ${X + 48} ${Z + 48}`); await sleep(4000);
    await k.send(`fill ${X - 2} ${Y - 2} ${Z - 2} ${X + w + 2} ${Y + h + 2} ${Z + d + 4} air`, 'time set 2500'); await sleep(800);
    const lines = await k.place(m, X, Y, Z);
    await k.shell(m, X, Y, Z, [[10, 0, d, 14, 4, d]]);                                               // walled in on every side, only the cells in front of the door open
    await k.send(`fill ${X + 8} ${Y} ${Z + d} ${X + 16} ${Y} ${Z + d + 4} minecraft:stone`);                 // the street in front of the door
    await sleep(1500);
    console.log(`placed with ${lines} commands`);
    const obj = await k.ask('scoreboard objectives list');
    k.check(['arwtst', 'arltst', 'arstst'].every(o => obj.includes(o)), 'the three scoreboard objectives exist after placing');
    await k.send('gamerule commandBlockOutput false');                                              // the world owner does this, the machine does not
    // in through the door
    await k.send(`tp player ${X + 12.5} ${Y + 1} ${Z + d + 1.5} 180 0`); await sleep(2500);
    await k.walk(bot, X + 12.5, Z + d - 3);
    k.check(bot.entity.position.z < Z + d - 2 && bot.entity.position.z > Z + 5, `the player walked through the door into the hall (z ${(bot.entity.position.z - Z).toFixed(1)})`);

    if (only.includes('whack')) {
        const g = m.ports.whack; await goto(g);
        await bot.look(Math.PI / 2, 0, true);                                                          // face west
        let r = await whack(g, 'win');
        k.check(r.over === 'win' && r.bars >= 7 && /YOU WIN/.test(r.s), `WHACK win: ${r.bars} of 10 hits on the bar, win lamp lit, sign: ${r.s}`);
        r = await whack(g, 'lose');
        k.check(r.over === 'lose' && r.bars === 0 && /YOU LOSE/.test(r.s), `WHACK loss after START: ${r.bars} hits, lose lamp lit, sign: ${r.s}`);
        r = await whack(g, 'win');
        k.check(r.over === 'win' && r.bars >= 7, `WHACK win again after the reset: ${r.bars} hits`);
        k.check(actionbars >= 10, `WHACK the action bar shows the score to the player (${actionbars} messages)`);
        await press(g.start); await sleep(700);
        const clean = (await k.count([g.win, g.lose, ...g.bar].map(W), 'minecraft:redstone_lamp[lit=true]'));
        k.check(clean === 0, `WHACK START clears the bar and the win and lose lamps (${clean} lit)`);
    }
    if (only.includes('lights')) {
        const g = m.ports.lights; await goto(g);                      // face north
        let r = await lights(g, 'win');
        k.check(r.win && r.left === 0 && /YOU WIN/.test(r.s), `LIGHTS OUT win in ${r.sol.n} moves: win lamp lit, ${r.left} lamps left, sign: ${r.s}`);
        r = await lights(g, 'lose');
        k.check(r.lose && !r.win && /YOU LOSE/.test(r.s), `LIGHTS OUT loss after 12 moves: lose lamp lit, sign: ${r.s}`);
        const before = r.puzzle.join();
        r = await lights(g, 'win');
        k.check(r.win && r.left === 0, `LIGHTS OUT win again after the reset in ${r.sol.n} moves (new puzzle ${r.puzzle.join() !== before ? 'differs' : 'is the same'})`);
    }
    if (only.includes('simon')) {
        const g = m.ports.simon; await goto(g); await bot.look(-Math.PI / 2, 0, true);                 // face east
        let r = await simon(g, 'win');
        k.check(r.win && r.bars === 5 && /YOU WIN/.test(r.s), `SIMON win: 5 rounds, ${r.bars} bar lamps, win lamp lit, sign: ${r.s}`);
        r = await simon(g, 'lose');
        k.check(r.lose && !r.win && /YOU LOSE/.test(r.s), `SIMON loss on a wrong pad: lose lamp lit, sign: ${r.s}`);
        r = await simon(g, 'win');
        k.check(r.win && r.bars === 5, `SIMON win again after the reset: ${r.bars} bar lamps`);
    }
} catch (e) { console.log('ERROR', e.stack || e.message); k.fails++; }
finally { await k.close(); }
