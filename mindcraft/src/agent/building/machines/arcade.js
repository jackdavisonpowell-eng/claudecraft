// Arcade hall: three mini games, one console on each wall (west WHACK, north LIGHTS OUT, east SIMON), 25 x 8 x 17, door in the south wall.
// x east, z south, y=0 is the floor layer, people stand at y=1. Every console is a flat wall of lamps, buttons and signs with five layers of machinery behind it.
//   WHACK       lamps light one at a time, press the button under the lit lamp within 2.5 s. 10 rounds, 7 hits wins. One person, or two taking turns.
//   LIGHTS OUT  3x3 lamps, a button toggles its lamp and the four next to it. Switch all nine off in 12 moves. A random puzzle that is always solvable.
//   SIMON       four pads flash a longer and longer pattern, press it back. Five rounds wins, one wrong press loses. Good for two people.
// START restarts a game from scratch at any moment (mid game, after a win or a loss), so START is the reset.
// REAL REDSTONE: every button, the redstone lamps (lit by a redstone block that a command swaps in and out behind them), and the repeating command block that
//   only runs while its power block is in, so a game nobody plays costs the server nothing.
// COMMAND BLOCKS: the rules (random picks, counting, timing, win check, signs, action bar). Needs `random value` (1.20.3+), execute, scoreboard, data modify.
// One command block in the corner (x1, y1..6, z1) runs once when the hall is placed: it makes the three scoreboard objectives. It does NOT touch gamerules:
//   set `gamerule commandBlockOutput false` in the world yourself, or the command blocks write into op chat on every action.
// MUST STAY OPEN: the door cells (x 11..13, y 1..3, z 16), the hall air (x 5..19, y 1..6, z 5..15) and the cell in front of the door.
// Needs: command blocks enabled, chunks loaded. Mob griefing and peaceful do not matter.
import { chain, snake, nameOf, signData, signSet } from './commands.js';

export function arcade(options = {}) {
    const P = Object.assign({ wall: 'minecraft:quartz_block', floor: 'minecraft:smooth_quartz', trim: 'minecraft:chiseled_quartz_block', glass: 'minecraft:glass', lamp: 'minecraft:sea_lantern', stairs: 'minecraft:quartz_stairs', slab: 'minecraft:quartz_slab' }, options.palette || {});
    const id = String(options.id || Math.random().toString(36).slice(2, 7)).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6) || 'x';
    const w = 25, h = 8, d = 17, size = [w, h, d], HALL = [5, 1, 5, 19, 6, 15], AIR = 'minecraft:air', RB = 'minecraft:redstone_block';
    const map = new Map(), late = [];
    const set = (x, y, z, state, data) => map.set(`${x},${y},${z}`, { x, y, z, state, ...(data ? { data } : {}) });
    const box = (x0, y0, z0, x1, y1, z1, s) => { for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) set(x, y, z, s); };
    const put = cells => { for (const c of cells) map.set(`${c.x},${c.y},${c.z}`, c); };
    const sign = (c, facing, lines) => late.push({ x: c[0], y: c[1], z: c[2], state: `minecraft:oak_wall_sign[facing=${facing}]`, data: signData(lines) });
    const plain = (c, state) => late.push({ x: c[0], y: c[1], z: c[2], state });

    box(0, 0, 0, w - 1, 0, d - 1, P.floor); box(0, 1, 0, w - 1, 7, d - 1, P.wall); box(HALL[0], 1, HALL[2], HALL[3], 6, HALL[5], AIR);
    box(11, 1, d - 1, 13, 3, d - 1, AIR);                                                        // door
    box(10, 1, d - 1, 10, 4, d - 1, P.trim); box(14, 1, d - 1, 14, 4, d - 1, P.trim); box(11, 4, d - 1, 13, 4, d - 1, P.trim);
    box(6, 2, d - 1, 8, 4, d - 1, P.glass); box(16, 2, d - 1, 18, 4, d - 1, P.glass);
    for (const x of [7, 12, 17]) for (const z of [7, 11, 15]) set(x, 7, z, P.lamp);
    sign([12, 5, d - 2], 'north', ['ARCADE', 'three games', 'press START at', 'any console']);

    // ---- the command side
    const mk = obj => {
        const s = n => `#${n} ${obj}`;
        return {
            s, set: (n, v) => `scoreboard players set ${s(n)} ${v}`, add: (n, v = 1) => `scoreboard players add ${s(n)} ${v}`,
            is: (n, range) => `if score ${s(n)} matches ${range}`, eq: (a, b) => `if score ${s(a)} = ${s(b)}`, ne: (a, b) => `unless score ${s(a)} = ${s(b)}`, ge: (a, b) => `if score ${s(a)} >= ${s(b)}`, gt: (a, b) => `if score ${s(a)} > ${s(b)}`,
            op: (a, o, b) => `scoreboard players operation ${s(a)} ${o} ${s(b)}`,
            ex: (conds, run) => r => `execute ${[].concat(conds).join(' ')} run ${typeof run === 'function' ? run(r) : run}`,
            rnd: (conds, n, a, b) => `execute ${[...[].concat(conds), `store result score ${s(n)} run random value ${a}..${b}`].join(' ')}`,
        };
    };
    const panel = (O, U, N, W) => ({ W, N: nameOf(N), at: (u, v, f = 0) => [O[0] + u * U[0] + f * N[0], v, O[2] + u * U[2] + f * N[2]] });
    const hall = r => { const b = r.box(...HALL); return `execute positioned ${b.pos} run title @a[${b.sel}]`; };
    const bar = (obj, parts) => r => `${hall(r)} actionbar [${parts.map(p => (typeof p === 'string' ? `{"text":"${p}"}` : `{"score":{"name":"#${p[0]}","objective":"${obj}"}}`)).join(',')}]`;
    const said = text => r => `${hall(r)} actionbar {"text":"${text}"}`;

    // a console: lamps with a hidden power cell behind each, buttons with a command block behind each, and the START / status / win / lose furniture
    function consoleOf(pl, key, name, statusUV, titleUV, winUV, loseUV) {
        const obj = `ar${key}${id}`, X = mk(obj), W = pl.W, info = { obj, lamps: [], buttons: [], bar: [] };
        const lamp = (u, v) => { set(...pl.at(u, v, 0), 'minecraft:redstone_lamp[lit=false]'); return pl.at(u, v, -1); };
        const blocks = [];
        const button = (u, v, cmd) => { plain(pl.at(u, v, 1), `minecraft:stone_button[face=wall,facing=${pl.N}]`); const cb = chain([pl.at(u, v, -1), pl.at(u, v + 1, -1)], [cmd], size); put(cb); blocks.push(cb[0]); info.buttons.push(pl.at(u, v, 1)); };
        const pad = (u, v, n) => { button(u, v, X.set('p', n)); sign(pl.at(u, v + 1, 1), pl.N, [String(n)]); };
        const on = c => r => `setblock ${r.p(c)} ${RB}`;
        const fillRB = (v0, v1) => r => `fill ${r.p(pl.at(0, v0, -1))} ${r.p(pl.at(W - 1, v1, -1))} ${P.wall} replace ${RB}`;
        const offAll = fillRB(1, 6), offRow = v => fillRB(v, v);
        // after a press the command block behind the button still believes it is powered (no update reaches it when the button is swapped), so it would
        // ignore the next press: put every button command block back as a fresh one, and the buttons too, which also frees one that is still held in.
        const reset = cond => [...blocks.map(cb => X.ex(cond, r => `setblock ${r.p([cb.x, cb.y, cb.z])} ${cb.state}${cb.data.replace(/Command:'(.*)',auto/, 'Command:"$1",auto')}`)), X.ex(cond, r => `fill ${r.p(pl.at(0, 3, 1))} ${r.p(pl.at(W - 1, 3, 1))} minecraft:air replace minecraft:stone_button`),
            ...info.buttons.map(b => X.ex(cond, r => `setblock ${r.p(b)} minecraft:stone_button[face=wall,facing=${pl.N}]`))];
        const peng = pl.at(0, 0, -3), run = onOff => r => `setblock ${r.p(peng)} ${onOff ? RB : P.floor}`;   // the engine's power block, under its repeating block
        const winP = lamp(...winUV), loseP = lamp(...loseUV), sg = pl.at(...statusUV, 1);
        sign(pl.at(winUV[0], winUV[1] + 1, 1), pl.N, ['WIN']); sign(pl.at(loseUV[0], loseUV[1] + 1, 1), pl.N, ['LOSE']);
        plain(pl.at(0, 1, 1), `minecraft:stone_button[face=wall,facing=${pl.N}]`); sign(pl.at(0, 2, 1), pl.N, ['START', 'also resets']);
        sign(sg, pl.N, [name, 'press START']); sign(pl.at(...titleUV, 1), pl.N, [name]);
        const setSign = lines => r => signSet(r.p(sg), lines);
        // the end of a game: st=3 shows the result, st=4 switches the engine off
        const ending = (winC, loseC, text) => [
            X.ex([X.is('st', 3), ...winC], on(winP)), X.ex([X.is('st', 3), ...loseC], on(loseP)),
            X.ex([X.is('st', 3), ...winC], setSign([name, 'YOU WIN', text, 'START = again'])), X.ex([X.is('st', 3), ...loseC], setSign([name, 'YOU LOSE', text, 'START = again'])),
            X.ex([X.is('st', 3), ...winC], said('YOU WIN')), X.ex([X.is('st', 3), ...loseC], said('YOU LOSE')),
            X.ex(X.is('st', 3), X.set('st', 4)), X.ex(X.is('st', 4), run(false)),
        ];
        const finish = (init, engine) => {
            put(chain([pl.at(0, 1, -1), ...snake(W, 6, 1, (a, b) => pl.at(a, 1 + b, -2))], init, size));
            put(chain(snake(W, 6, 2, (a, b, f) => pl.at(a, 1 + b, -3 - f)), engine, size, 'repeating'));
            return Object.assign(info, { start: pl.at(0, 1, 1), status: sg, win: pl.at(...winUV, 0), lose: pl.at(...loseUV, 0), stand: pl.at(Math.floor(W / 2), 1, 4) });
        };
        return { pl, X, obj, lamp, button, pad, on, offAll, offRow, reset, run, setSign, ending, finish, info };
    }

    // ======================= WHACK =======================
    const whackPl = panel([4, 0, 15], [0, 0, -1], [1, 0, 0], 11);
    const whack = (() => {
        const c = consoleOf(whackPl, 'w', 'WHACK', [4, 1], [10, 6], [8, 1], [10, 1]), { X, pl, obj } = c, U = [1, 3, 5, 7, 9];
        const lampP = U.map(u => c.lamp(u, 5)), barP = Array.from({ length: 10 }, (_, k) => c.lamp(k, 6));
        U.forEach((u, i) => { c.pad(u, 3, i + 1); c.info.lamps.push(pl.at(u, 5, 0)); }); barP.forEach((_, k) => c.info.bar.push(pl.at(k, 6, 0)));
        const init = [c.offAll, X.set('st', 1), X.set('t', 0), X.set('r', 0), X.set('hit', 0), X.set('p', 0), X.set('new', 0), X.set('res', 0), X.rnd([], 'gap', 10, 25),
            c.setSign(['WHACK', 'PLAYING', 'press the button', 'under the light']), said('GO'), c.run(true)];
        const engine = [
            X.add('t'),
            X.ex(X.is('st', 1), X.set('p', 0)),
            X.ex([X.is('st', 2), X.is('t', '50..')], X.set('res', 2)),                                // too slow
            X.ex([X.is('st', 2), X.is('p', '1..')], X.set('res', 2)),                                 // some button
            X.ex([X.is('st', 2), X.is('p', '1..'), X.eq('p', 'tgt')], X.set('res', 1)),               // the right one
            ...c.reset(X.is('res', '1..')), X.ex(X.is('res', '1..'), X.set('p', 0)),
            X.ex(X.is('res', 1), X.add('hit')),
            ...barP.map((p, k) => X.ex([X.is('res', 1), X.is('hit', k + 1)], c.on(p))),
            X.ex(X.is('res', '1..'), c.offRow(5)),
            X.ex(X.is('res', '1..'), X.add('r')), X.ex(X.is('res', '1..'), bar(obj, ['Hits ', ['hit'], ' in ', ['r'], ' rounds'])),
            X.ex(X.is('res', '1..'), X.set('t', 0)), X.ex(X.is('res', '1..'), X.set('st', 1)),
            X.rnd([X.is('res', '1..')], 'gap', 10, 25), X.ex(X.is('res', '1..'), X.set('res', 0)),
            X.ex(X.is('r', '10..'), X.set('st', 3)),
            X.ex([X.is('st', 1), X.ge('t', 'gap')], X.set('new', 1)), X.ex(X.is('new', 1), X.set('st', 2)),
            X.rnd([X.is('new', 1)], 'tgt', 1, 5),
            ...lampP.map((p, i) => X.ex([X.is('new', 1), X.is('tgt', i + 1)], c.on(p))),
            X.ex(X.is('new', 1), X.set('t', 0)), X.ex(X.is('new', 1), X.set('new', 0)),
            ...c.ending([X.is('hit', '7..')], [X.is('hit', '..6')], 'hits on the lamps'),
        ];
        return c.finish(init, engine);
    })();

    // ======================= SIMON =======================
    const simonPl = panel([20, 0, 5], [0, 0, 1], [-1, 0, 0], 11);
    const simon = (() => {
        const c = consoleOf(simonPl, 's', 'SIMON', [4, 1], [10, 6], [8, 1], [10, 1]), { X, pl, obj } = c, U = [1, 3, 5, 7], LEN = 5;
        const padP = U.map(u => c.lamp(u, 5)), barP = Array.from({ length: LEN }, (_, k) => c.lamp(k, 6));
        U.forEach((u, i) => { c.pad(u, 3, i + 1); c.info.lamps.push(pl.at(u, 5, 0)); }); barP.forEach((_, k) => c.info.bar.push(pl.at(k, 6, 0)));
        const seq = Array.from({ length: LEN }, (_, i) => `s${i + 1}`), up = n => Array.from({ length: n }, (_, i) => i + 1);
        const init = [c.offAll, X.set('st', 1), X.set('lvl', 1), X.set('sh', 1), X.set('idx', 1), X.set('t', -20), X.set('p', 0), X.set('ok', 0), X.set('done', 0), X.set('lose', 0), X.set('cur', 0),
            ...seq.map(n => X.rnd([], n, 1, 4)), c.setSign(['SIMON', 'watch the pads', 'then press them', 'in that order']), said('WATCH'), c.run(true)];
        const engine = [
            X.add('t'),
            X.ex(X.is('st', 1), X.set('p', 0)),
            ...up(LEN).map(i => X.ex([X.is('st', 1), X.is('t', 10), X.is('sh', i)], X.op('cur', '=', seq[i - 1]))),      // the pad to flash
            ...padP.map((p, j) => X.ex([X.is('st', 1), X.is('t', 10), X.is('cur', j + 1)], c.on(p))),
            X.ex([X.is('st', 1), X.is('t', '24..')], c.offRow(5)), X.ex([X.is('st', 1), X.is('t', '24..')], X.add('sh')), X.ex([X.is('st', 1), X.is('t', '24..')], X.set('t', 0)),
            X.ex([X.is('st', 1), X.gt('sh', 'lvl')], X.set('idx', 1)), X.ex([X.is('st', 1), X.gt('sh', 'lvl')], X.set('t', 0)), X.ex([X.is('st', 1), X.gt('sh', 'lvl')], X.set('st', 2)),
            X.ex([X.is('st', 2), X.is('t', '8..')], c.offRow(5)),
            ...up(LEN).map(i => X.ex([X.is('st', 2), X.is('p', '1..'), X.is('idx', i)], X.op('cur', '=', seq[i - 1]))),     // the pad that is next
            X.ex([X.is('st', 2), X.is('p', '1..'), X.eq('p', 'cur')], X.set('ok', 1)), X.ex([X.is('st', 2), X.is('p', '1..'), X.ne('p', 'cur')], X.set('ok', 2)),
            ...padP.map((p, j) => X.ex([X.is('ok', '1..'), X.is('p', j + 1)], c.on(p))),
            X.ex(X.is('ok', '1..'), X.set('t', 0)), ...c.reset(X.is('ok', '1..')), X.ex(X.is('ok', '1..'), X.set('p', 0)),
            X.ex(X.is('ok', 1), X.add('idx')), X.ex([X.is('ok', 1), X.gt('idx', 'lvl')], X.set('done', 1)),
            ...barP.map((p, k) => X.ex([X.is('done', 1), X.is('lvl', k + 1)], c.on(p))),
            X.ex(X.is('done', 1), X.add('lvl')), X.ex(X.is('done', 1), bar(obj, ['Round ', ['lvl'], ' of ' + LEN])), X.ex(X.is('done', 1), X.set('sh', 1)), X.ex(X.is('done', 1), X.set('t', -15)),
            X.ex(X.is('done', 1), c.offRow(5)), X.ex(X.is('done', 1), X.set('st', 1)), X.ex([X.is('done', 1), X.is('lvl', `${LEN + 1}..`)], X.set('st', 3)), X.ex(X.is('done', 1), X.set('done', 0)),
            X.ex(X.is('ok', 2), X.set('lose', 1)), X.ex(X.is('ok', 2), X.set('st', 3)), X.ex(X.is('ok', '1..'), X.set('ok', 0)),
            ...c.ending([X.is('lose', 0)], [X.is('lose', 1)], 'rounds on the bar'),
        ];
        return c.finish(init, engine);
    })();

    // ======================= LIGHTS OUT =======================
    const lightsPl = panel([5, 0, 4], [1, 0, 0], [0, 0, 1], 15);
    const lights = (() => {
        const c = consoleOf(lightsPl, 'l', 'LIGHTS OUT', [0, 4], [0, 6], [14, 5], [14, 2]), { X, pl, obj } = c, LIMIT = 12;
        const cellP = [], cells = [], near = [];
        for (let m = 1; m <= 9; m++) {
            const cx = (m - 1) % 3, cy = Math.floor((m - 1) / 3), u = 2 + 4 * cx, v = 6 - 2 * cy;
            cellP[m] = c.lamp(u, v); c.info.lamps[m - 1] = pl.at(u, v, 0); c.button(u + 2, v, X.set('p', m));
            near[m] = [m, ...[[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]].filter(([a, b]) => a >= 0 && a < 3 && b >= 0 && b < 3).map(([a, b]) => b * 3 + a + 1)];
        }
        const all = n => Array.from({ length: n }, (_, i) => i + 1), zero = all(9).map(j => X.is(`c${j}`, 0));
        const init = [c.offAll, X.set('st', 1), X.set('k', 8), X.set('m', 0), X.set('mv', 0), X.set('p', 0), X.set('two', 2), ...all(9).map(j => X.set(`c${j}`, 0)),
            c.setSign(['LIGHTS OUT', 'PLAYING', 'all lamps off', `in ${LIMIT} moves`]), said('SHUFFLING'), c.run(true)];
        const engine = [
            X.rnd([X.is('st', 1)], 'm', 1, 9),
            X.ex(X.is('st', 1), `scoreboard players remove ${X.s('k')} 1`),
            X.ex([X.is('st', 2), X.is('p', '1..')], X.op('m', '=', 'p')), X.ex([X.is('st', 2), X.is('p', '1..')], X.add('mv')),
            ...c.reset(X.is('p', '1..')), X.set('p', 0),
            ...all(9).flatMap(m => near[m].map(j => X.ex(X.is('m', m), X.add(`c${j}`)))),
            ...all(9).map(j => X.ex(X.is('m', '1..'), X.op(`c${j}`, '%=', 'two'))),
            ...all(9).flatMap(j => [X.ex([X.is('m', '1..'), X.is(`c${j}`, 1)], c.on(cellP[j])), X.ex([X.is('m', '1..'), X.is(`c${j}`, 0)], r => `setblock ${r.p(cellP[j])} ${P.wall}`)]),
            X.ex([X.is('st', 2), X.is('m', '1..')], bar(obj, ['Moves ', ['mv'], ' of ' + LIMIT])),
            X.ex([X.is('st', 2), X.is('m', '1..'), ...zero], X.set('st', 3)),
            X.ex([X.is('st', 2), X.is('mv', `${LIMIT}..`), X.is('m', '1..')], X.set('st', 5)),
            X.ex([X.is('st', 1), X.is('k', '..0'), ...zero], X.set('k', 1)), X.ex([X.is('st', 1), X.is('k', '..0')], X.set('st', 2)),
            X.set('m', 0),
            // st 3 = solved, st 5 = out of moves; both go on through the common ending as 3 with a lose flag
            X.ex(X.is('st', 5), X.set('lose', 1)), X.ex(X.is('st', 5), X.set('st', 3)),
            ...c.ending([X.is('lose', 0)], [X.is('lose', 1)], 'moves on the clock'),
        ];
        init.splice(2, 0, X.set('lose', 0));
        return c.finish(init, engine);
    })();

    // ---- one-time setup, powered last so that it fires once
    const setup = [`scoreboard objectives add ar${'w'}${id} dummy`, `scoreboard objectives add ar${'l'}${id} dummy`, `scoreboard objectives add ar${'s'}${id} dummy`];
    put(chain([1, 2, 3, 4, 5, 6].map(y => [1, y, 1]), setup, size));
    plain([2, 1, 1], RB);

    return {
        name: 'Arcade', size, front: 'south', cells: [...[...map.values()].sort((a, b) => a.y - b.y), ...late],
        ports: { in: [12, 1, d - 1], door: [12, 1, d - 1], hall: HALL, id, whack, lights, simon },
        use: 'Walk in the south door. West wall WHACK (press the button under the lit lamp, 7 of 10 wins), north wall LIGHTS OUT (turn all nine lamps off in 12 moves), east wall SIMON (repeat the flashing pads, five rounds). The stone button at the bottom left of each console is START and also resets; the sign beside it shows the result.',
    };
}
