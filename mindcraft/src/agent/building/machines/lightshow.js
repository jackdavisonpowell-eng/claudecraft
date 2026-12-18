// Light show: a wall of lamps (width 4..32, height 2..16) that plays four patterns one after the other (rising bands, sweeping bands, shrinking and growing frames,
// a burst from the middle) at night and rests, all dark, by day. Night = time of day 13000..23000, read from the clock, so a roof over it does not matter.
// Size [width + 2, height + 2, depth] with depth = 4 + the planes of machinery behind the lamps (1 or 2 or more, it grows with the number of commands). Front = SOUTH:
// the lamps face south at the last z layer, x 1..width, y 1..height. Floor y=0, a roof y=height+1, side pillars x=0 and x=width+1. There is no door, nobody walks in.
// REAL REDSTONE: a hopper clock (two hoppers pass one item back and forth, 8 ticks each way, a comparator reads it) pulses a command block every 16 ticks, silent.
//   No clock is faster than 16 ticks; a frame of the show is one pulse. Lamps are redstone lamps (dark) and glowing blocks (lit), swapped with fill, never powered.
// COMMAND BLOCKS: the pulse runs about 150 cheap commands (one time query, a counter, and per frame one fill that only runs on its own frame). No sound, no particles.
// One command block at the top left corner makes the scoreboard objective once, when the show is placed. It does not touch gamerules: set `gamerule commandBlockOutput false`
// in the world yourself, or every pulse writes lines into op chat.
// MUST STAY OPEN: nothing. Walls built around it change nothing; only the lamp face has to stay free if people are meant to see it.
// lightshow({ width = 16, height = 8, palette, id })
import { chain, snake } from './commands.js';

export function lightshow(options = {}) {
    const W = Math.max(4, Math.min(32, Math.floor(options.width ?? 16))), H = Math.max(2, Math.min(16, Math.floor(options.height ?? 8)));
    const P = Object.assign({ wall: 'minecraft:quartz_block', floor: 'minecraft:smooth_quartz', trim: 'minecraft:chiseled_quartz_block', glass: 'minecraft:glass', lamp: 'minecraft:sea_lantern', stairs: 'minecraft:quartz_stairs', slab: 'minecraft:quartz_slab' }, options.palette || {});
    const id = String(options.id || Math.random().toString(36).slice(2, 7)).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6) || 'x', obj = `ls${id}`;
    const OFF = 'minecraft:redstone_lamp[lit=false]', ON = [P.lamp, 'minecraft:glowstone', 'minecraft:pearlescent_froglight', 'minecraft:verdant_froglight'];
    const s = n => `#${n} ${obj}`;

    // ---- the patterns: frames of ops, an op is a fill of lamp cells (u 0..W-1, v 0..H-1) with `on` or off
    const all = [0, 0, W - 1, H - 1], frames = [];
    const band = (lo, hi, axis) => (axis === 'v' ? [0, lo, W - 1, Math.min(H - 1, hi)] : [lo, 0, Math.min(W - 1, hi), H - 1]);
    const bounce = n => [...Array.from({ length: n }, (_, i) => i), ...Array.from({ length: Math.max(0, n - 2) }, (_, i) => n - 2 - i)];
    const sweep = (len, axis, on) => { const step = Math.ceil(len / Math.min(len, 10)), n = Math.ceil(len / step); for (const k of bounce(n)) frames.push([{ box: all }, { box: band(k * step, k * step + step - 1, axis), on }]); };
    sweep(H, 'v', 0); sweep(W, 'u', 1);
    const rings = Math.ceil(Math.min(W, H) / 2);
    for (const r of [...Array.from({ length: rings }, (_, i) => i), ...Array.from({ length: Math.max(0, rings - 2) }, (_, i) => rings - 2 - i)]) frames.push([{ box: all }, { box: [r, r, W - 1 - r, H - 1 - r], on: 2, outline: true }]);
    const mid = Math.floor((W - 1) / 2), grow = Math.ceil(W / 2);
    for (let k = 0; k < grow; k++) frames.push([{ box: all }, { box: [Math.max(0, mid - k), 0, Math.min(W - 1, mid + 1 + k), H - 1], on: 3 }]);
    frames.push([{ box: all, on: 3 }], [{ box: all }]);
    const N = frames.length;

    // ---- the commands of one pulse
    const lampCell = (u, v, z) => [1 + u, 1 + v, z];
    const cmds = () => [   // z of the lamp plane is only known once the planes are counted, so the fills are made by function
        `execute store result score ${s('t')} run time query daytime`,
        `scoreboard players set ${s('n')} 0`,
        `execute if score ${s('t')} matches 13000..23000 run scoreboard players set ${s('n')} 1`,
        `execute if score ${s('n')} matches 1 run scoreboard players add ${s('f')} 1`,
        `execute if score ${s('f')} matches ${N + 1}.. run scoreboard players set ${s('f')} 1`,
        `execute if score ${s('n')} matches 0 run scoreboard players set ${s('f')} 0`,
        z => r => `execute if score ${s('n')} matches 0 run fill ${r.p(lampCell(0, 0, z))} ${r.p(lampCell(W - 1, H - 1, z))} ${OFF}`,
        ...frames.flatMap((ops, k) => ops.map(op => z => r => `execute if score ${s('n')} matches 1 if score ${s('f')} matches ${k + 1} run fill ${r.p(lampCell(op.box[0], op.box[1], z))} ${r.p(lampCell(op.box[2], op.box[3], z))} ${op.on === undefined ? OFF : ON[(op.on) % ON.length]}${op.outline ? ' outline' : ''}`)),
    ];
    const count = cmds().length;
    const kb = Math.ceil(count / (W * H)), d = kb + 4, zl = d - 1, size = [W + 2, H + 2, d];

    const map = new Map(), late = [];
    const set = (x, y, z, state, data) => map.set(`${x},${y},${z}`, { x, y, z, state, ...(data ? { data } : {}) });
    const box = (x0, y0, z0, x1, y1, z1, st) => { for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) set(x, y, z, st); };
    const put = cs => { for (const c of cs) map.set(`${c.x},${c.y},${c.z}`, c); };
    box(0, 0, 0, W + 1, 0, d - 1, P.floor); box(0, 1, 0, W + 1, H + 1, d - 1, P.wall);          // everything solid, then the lamps and the room behind them are cut out
    box(1, 1, zl, W, H, zl, OFF);
    for (let x = 1; x <= W; x++) set(x, H + 1, zl, P.trim);                                    // a trim line over the lamps
    box(1, 1, 1, W, H, d - 3, 'minecraft:air');                                               // the machine room (z 1 .. d-3)
    // hopper clock on the first plane, bottom row
    set(1, 1, 1, 'minecraft:air');                                                             // the head is made below
    set(2, 1, 1, 'minecraft:comparator[facing=east]');
    set(3, 1, 1, 'minecraft:hopper[facing=east]'); set(4, 1, 1, 'minecraft:hopper[facing=west]', '{Items:[{Slot:0b,id:"minecraft:stone",count:1}]}');
    // the pulse chain: head (needs the pulse) at (1,1,1), then a snake through the planes z 2 .. d-3
    const cells = [[1, 1, 1], ...snake(W, H, kb, (a, b, c) => [1 + a, 1 + b, 2 + c])];
    put(chain(cells, cmds().map((c, i) => (typeof c === 'function' ? c(zl) : c)), size));
    // one-time setup at the top left of the back wall, powered last
    put(chain([[0, H, 0], [0, H - 1, 0]], [`scoreboard objectives add ${obj} dummy`], size));
    late.push({ x: 0, y: H, z: 1, state: 'minecraft:redstone_block' });
    return {
        name: `Light show ${W}x${H}`, size, front: 'south', cells: [...[...map.values()].sort((a, b) => a.y - b.y), ...late],
        ports: { view: [Math.floor((W + 1) / 2), 1, zl], wall: { x0: 1, y0: 1, z: zl, w: W, h: H }, obj, id, frames: N, commands: count, period: 16 },
        use: `A wall of ${W} by ${H} lamps on the south face. It lights up by itself in the night (time of day 13000 to 23000) with four patterns in turn and goes dark by day. Nothing to press.`,
    };
}
