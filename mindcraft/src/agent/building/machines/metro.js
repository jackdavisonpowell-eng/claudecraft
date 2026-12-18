// Metro: ONE track between two stations, the cart rides there and back on the same rails. Returns blocks, never touches a world.
//
// metro({ path, palette, names = ['Metro A', 'Metro B'], cart = 'A', call = true })
//   path = [x,y,z] points in order, first = station A, last = station B. Every leg runs along x OR z (90 degree bends at the points),
//   a leg may change height (one block per rail at most, so a leg of n rails climbs n-1 at the most, in practice leave slack).
//   The first and the last leg are at least 8 long and flat for the 8 rails of the station. Lines of 50 to 400 rails are meant.
// COORDINATES: every cell is RELATIVE to path[0] (= the hold rail of station A is 0,0,0). Place it at path[0] of the world. Cells reach
//   negative x, y and z (platforms on the left, a command tower below), so use `box` {x0..z1} (inclusive, relative) or `size`, not [0,size).
//
// Stations (same at both ends): the hold rail (an unpowered powered rail) is the very last rail, a short ramp up to a backstop block, with a
// wall block `inlet` on the side and a pillar with a button on the platform side. A cart that arrives climbs the ramp, is braked by the hold and waits.
// The powered hold lets gravity roll the cart back down, onto powered rails (redstone block under each), and it rides.
// Between the two there is one plain rail, or the hold would be powered by the next powered rail all the time.
//
// ONE BUTTON per station does both: it sends the cart that waits here, and when no cart is here it CALLS the cart from the other end.
// Calling needs the other end, and the whole line, to be loaded, which it is not when nobody is near. Redstone can not reach that far,
// so the button feeds a tower of command blocks under the platform (needs enable-command-block=true): it forceloads the chunks along the
// line, powers the inlet of the other hold for a few seconds, and drops the forceload again after the estimated ride time.
// Without command blocks (call: false) the button only sends the cart that is here, and a call only works while the far end is loaded.
// Caveats: `forceload remove` also drops a forceload someone else set on the same chunks; pressing a call button twice inside the ride
// time is harmless but may free the chunks a little early (the cart then waits until somebody comes near it).
//
// Cells that must stay open: every rail, 3x3 wide and 4 high around it, the platforms, the pillar buttons, and the command tower under the platform.
// Normal riding needs nothing loaded but the surroundings of the rider: the redstone blocks keep the rails powered without any ticking.

const DIR = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
const OPP = { north: 'south', south: 'north', east: 'west', west: 'east' };
const nameOf = (dx, dz) => (dx > 0 ? 'east' : dx < 0 ? 'west' : dz > 0 ? 'south' : 'north');
const mc = b => (b.includes(':') ? b : `minecraft:${b}`);
const S = 8; // rails of flat, straight station at each end

function track(path) {
    if (!Array.isArray(path) || path.length < 2) throw new Error('metro: path needs at least 2 points');
    const o = path[0], P = path.map(p => {
        if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isInteger)) throw new Error('metro: points are [x,y,z] whole numbers');
        return [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
    });
    const cells = [{ x: 0, y: 0, z: 0 }], legs = P.length - 1;
    for (let j = 0; j < legs; j++) {
        const [a, b] = [P[j], P[j + 1]], dx = b[0] - a[0], dz = b[2] - a[2], dy = b[1] - a[1];
        if ((dx !== 0) === (dz !== 0)) throw new Error(`metro: leg ${j + 1} must run along x or z`);
        const n = Math.abs(dx + dz), k = Math.abs(dy), sg = Math.sign(dy), ux = Math.sign(dx), uz = Math.sign(dz);
        if (n < 2 || ((j === 0 || j === legs - 1) && n < (legs === 1 ? 2 * S : S))) throw new Error(`metro: leg ${j + 1} is too short`);
        const ia = cells.length - 1, ib = ia + n;
        // the climb sits in the middle of the leg; the rails at both ends of the leg (bends, stations) stay flat
        let lo = ia + 1, hi = ib - k - (sg < 0 ? 1 : 0);
        if (j === 0) lo = Math.max(lo, S);
        if (j === legs - 1) hi -= S - 1;
        if (k && lo > hi) throw new Error(`metro: leg ${j + 1} is too short for a climb of ${k} (needs ${k + 2 + (j === 0 ? S - 1 : 0) + (j === legs - 1 ? S - 1 : 0)} rails)`);
        const s = Math.round((lo + hi) / 2);
        for (let t = 1; t <= n; t++) cells.push({ x: a[0] + ux * t, z: a[2] + uz * t, y: a[1] + sg * Math.min(k, Math.max(0, ia + t - s)) });
    }
    const seen = new Set();
    for (const c of cells) { const q = `${c.x},${c.z}`; if (seen.has(q)) throw new Error('metro: the line crosses itself'); seen.add(q); }
    const L = cells.length;
    cells.forEach((c, i) => {
        const p = cells[i - 1], q = cells[i + 1];
        c.dq = nameOf(q ? q.x - c.x : c.x - p.x, q ? q.z - c.z : c.z - p.z);
        c.dp = p ? nameOf(p.x - c.x, p.z - c.z) : OPP[c.dq];
        c.corner = c.dp !== OPP[c.dq];
        const upN = !!q && q.y > c.y, upP = !!p && p.y > c.y;
        if (upN && upP) throw new Error('metro: a valley without a flat rail at the bottom');
        if (c.corner && (upN || upP)) throw new Error('metro: a bend on a slope');
        c.slope = upN || upP;
        if (c.slope) c.shape = `ascending_${upN ? c.dq : c.dp}`;
        else if (c.corner) c.shape = `${[c.dp, c.dq].find(d => d === 'north' || d === 'south')}_${[c.dp, c.dq].find(d => d === 'east' || d === 'west')}`;
        else c.shape = c.dp === 'east' || c.dp === 'west' ? 'east_west' : 'north_south';
        c.role = i === 0 || i === L - 1 ? 'hold' : i === 1 || i === L - 2 || c.corner ? 'plain' : 'powered';
        if (c.role === 'hold') c.shape = `ascending_${i === 0 ? c.dp : c.dq}`; // a ramp up to the backstop: it holds the cart when unpowered, gravity rolls it back when powered
    });
    return { cells, P, legs };
}

export function metro({ path, palette = {}, names = ['Metro A', 'Metro B'], cart = 'A', call = true } = {}) {
    const pal = { wall: 'quartz_bricks', floor: 'smooth_quartz', trim: 'chiseled_quartz_block', glass: 'glass', lamp: 'sea_lantern', stairs: 'quartz_stairs', slab: 'quartz_slab', ...palette };
    for (const k in pal) pal[k] = mc(pal[k]);
    const { cells, P, legs } = track(path), L = cells.length;
    const K = (x, y, z) => `${x},${y},${z}`, PH = [0, 1, 2, 3].map(() => new Map()); // air, solids, rails, buttons and signs
    const put = (ph, [x, y, z], state, data) => PH[ph].set(K(x, y, z), { x, y, z, state, ...(data ? { data } : {}) });
    const text = (...l) => `{front_text:{messages:[${[0, 1, 2, 3].map(i => `'{"text":"${(l[i] || '').replace(/["'\\]/g, '')}"}'`).join(',')}]}}`;
    const columns = new Set(cells.map(c => `${c.x},${c.z}`));

    // the tunnel: 3 wide, 4 high around every rail, then bed and rails
    for (const c of cells) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let y = 0; y <= 3; y++) put(0, [c.x + a, c.y + y, c.z + b], 'minecraft:air');
    cells.forEach((c, i) => {
        const pw = c.role === 'powered';
        put(1, [c.x, c.y - 1, c.z], pw ? 'minecraft:redstone_block' : pal.floor);
        put(2, [c.x, c.y, c.z], c.role === 'plain' ? `minecraft:rail[shape=${c.shape}]` : `minecraft:powered_rail[shape=${c.shape},powered=${pw}]`);
        if (i % 6 === 3 && !c.corner && i > S && i < L - 1 - S) { // a light in the bed, to the right of the way
            const f = DIR[c.dq], lx = c.x - f[1], lz = c.z + f[0];
            if (!columns.has(`${lx},${lz}`)) put(1, [lx, c.y - 1, lz], pal.lamp);
        }
    });

    // ---- stations
    const frame = back => {
        const i = back ? L - 1 : 0, c = cells[i], n = cells[back ? i - 1 : i + 1], f = [n.x - c.x, n.z - c.z], l = [-f[1], f[0]];
        return { c, f, l, fn: nameOf(...f), ln: nameOf(...l), at: (df, dl, dy = 0) => [c.x + f[0] * df + l[0] * dl, c.y + dy, c.z + f[1] * df + l[1] * dl] };
    };
    const fr = [frame(false), frame(true)], hold = fr.map(F => F.at(0, 0)), label = ['A', 'B'];
    for (const F of fr) { // the platform must not lie on the line
        for (let df = 0; df < S; df++) for (let dl = 1; dl <= 5; dl++) { const p = F.at(df, dl); if (columns.has(`${p[0]},${p[2]}`)) throw new Error('metro: the line runs into a station platform'); }
    }
    const legCells = []; // forceload rectangles, one per leg
    for (let j = 0; j < legs; j++) {
        const xs = [P[j][0], P[j + 1][0]], zs = [P[j][2], P[j + 1][2]];
        legCells.push([Math.min(...xs) - 1, Math.min(...zs) - 1, Math.max(...xs) + 1, Math.max(...zs) + 1]);
    }
    const D = Math.ceil(L / 6.5 * 20) + 160; // ticks the forceload stays: the ride time of an empty cart and some slack
    const R = (from, to) => [0, 1, 2].map(i => `~${to[i] - from[i]}`).join(' ');
    const RC = (from, a, b) => `~${a - from[0]} ~${b - from[2]}`;
    const towers = [];

    fr.forEach((F, s) => {
        const other = fr[1 - s], name = names[s], dest = names[1 - s], dirName = F.ln, back = OPP[dirName];
        // platform: 4 wide on the right of the way, back wall with a sign and lights
        for (let df = 0; df < S; df++) {
            for (let dl = 1; dl <= 4; dl++) put(1, F.at(df, dl, -1), dl === 1 ? pal.trim : pal.floor);
            for (let dy = -1; dy <= 3; dy++) put(1, F.at(df, 5, dy), dy === 2 && (df === 1 || df === 6) ? pal.lamp : pal.wall);
            for (let dl = 1; dl <= 4; dl++) for (let dy = 0; dy <= 3; dy++) put(0, F.at(df, dl, dy), 'minecraft:air');
        }
        put(3, F.at(3, 4, 1), `minecraft:oak_wall_sign[facing=${back}]`, text('Metro', name, `to ${dest}`));
        // hold: backstop behind it, the inlet on the left, the pillar with the button on the right
        for (const dy of [0, 1]) { put(1, F.at(-1, 0, dy), pal.wall); put(1, F.at(0, -1, dy), pal.wall); put(1, F.at(0, 1, dy), pal.wall); }
        put(1, F.at(-1, 0, -1), pal.floor);
        put(3, F.at(0, 2), `minecraft:oak_button[face=wall,facing=${dirName},powered=false]`);
        put(3, F.at(0, 2, 1), `minecraft:oak_wall_sign[facing=${dirName}]`, text('Button:', 'ride to', dest, call ? '(or call cart)' : ''));
        if (!call) return;

        // command tower under the pillar: the first block is powered by the pillar when the button is pressed
        const flag = F.at(0, 3, -3), inlet = other.at(0, -1), here = hold[s], T = hold[1 - s];
        const lines = []; // [delay, command(pos)]
        const G = (p, c) => `execute if block ${R(p, flag)} minecraft:emerald_block run ${c}`;
        lines.push([0, p => `execute positioned ${R(p, here)} unless entity @e[type=minecraft:minecart,distance=..2.5] run setblock ${R(p, flag)} minecraft:emerald_block`]);
        legCells.forEach(r => lines.push([0, p => G(p, `forceload add ${RC(p, r[0], r[1])} ${RC(p, r[2], r[3])}`)]));
        for (let t = 0; t < 3; t++) lines.push([20, p => G(p, `execute if loaded ${R(p, inlet)} run setblock ${R(p, inlet)} minecraft:redstone_block`)]);
        lines.push([30, p => `execute if block ${R(p, inlet)} minecraft:redstone_block run setblock ${R(p, inlet)} ${pal.wall}`]);
        legCells.forEach((r, j) => lines.push([j ? 0 : D, p => G(p, `forceload remove ${RC(p, r[0], r[1])} ${RC(p, r[2], r[3])}`)]));
        lines.push([0, p => `setblock ${R(p, flag)} minecraft:stone`]);
        lines.forEach(([delay, cmd], k) => {
            const p = F.at(0, 1, -1 - k), data = `{Command:"${cmd(p)}",TrackOutput:0b,auto:${k ? 1 : 0}b${delay ? `,TickDelay:${delay}` : ''}}`;
            put(1, p, `minecraft:${k ? 'chain_command_block' : 'command_block'}[facing=down]`, data);
        });
        put(1, flag, 'minecraft:stone');
        towers.push(lines.length);
    });

    const entities = [{ ...(cart === 'B' ? { x: hold[1][0], y: hold[1][1], z: hold[1][2] } : { x: 0, y: 0, z: 0 }), summon: 'minecraft:minecart' }];
    const order = [];
    PH.forEach(m => order.push(...[...m.values()].sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x)));
    const last = new Map(); order.forEach(c => last.set(K(c.x, c.y, c.z), c)); // a later phase replaces an earlier cell at the same spot
    const final = [], seen = new Set();
    for (const c of order) { const key = K(c.x, c.y, c.z); if (last.get(key) === c && !seen.has(key)) { seen.add(key); final.push(c); } }
    const lo = i => Math.min(...final.map(c => [c.x, c.y, c.z][i])), hi = i => Math.max(...final.map(c => [c.x, c.y, c.z][i]));
    const box = { x0: lo(0), y0: lo(1), z0: lo(2), x1: hi(0), y1: hi(1), z1: hi(2) };
    return {
        name: 'Metro',
        size: [box.x1 - box.x0 + 1, box.y1 - box.y0 + 1, box.z1 - box.z0 + 1],
        box, // inclusive, relative to path[0]
        front: fr[0].ln,
        cells: final,
        ports: { in: fr[0].at(2, 2), out: fr[1].at(2, 2) },
        entities,
        rails: cells.length,
        stations: fr.map((F, s) => ({ name: names[s], hold: hold[s], button: F.at(0, 2), facing: F.ln, stand: F.at(2, 2), flag: F.at(0, 3, -3), commands: towers[s] || 0 })),
        forceloadTicks: D,
        use: `Walk onto the platform of ${names[0]} or ${names[1]}, step into the cart on the rail (right click), press the oak button on the pillar next to it: the cart rides to the other station and stops by itself. `
            + (call ? 'No cart at your station? Press the same button: it calls the cart from the other end (command blocks load the line for the ride, then release it). ' : 'No cart at your station? Press the button only once the cart was sent from here; this line has no call. ')
            + 'To ride back press the button of the station you are at.',
    };
}
