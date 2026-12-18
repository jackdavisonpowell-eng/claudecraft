// Subway: underground stations joined by a closed loop of rails you can ride. Returns blocks, never touches a world.
//
// subway({ stations: [{ name, x, y, z, side }], depth = 12, palette })
//   x,y,z = ground level spot of the station entrance (world coordinates). side = 'south' (default) or 'north':
//   the way the stairs run down from the pavilion. The hall lies at the end of the stairs, `depth` blocks lower.
//   Stations must be in order along x (all increasing or all decreasing), at least 40 blocks apart in x.
//
// The line is ONE closed loop with two lanes: the forward lane visits station 1, 2, ... n, a U-turn at the end
// brings the cart onto the back lane that visits n ... 1, a U-turn at the start closes the loop.
// Every station hall has an island platform between the two lanes. On each lane there is one HOLD rail: an unpowered
// powered rail on a small downhill slope, with a second one in front of it that brakes the incoming cart. The cart stops on it by itself. A button on each side of the cart
// (two pillars with oak buttons, one on the platform side, one on the outer side) powers it for 1.5 seconds, the cart
// rolls off by gravity and the powered rails (redstone block under each) keep it at full speed.
// `carts` (hold indexes, default [0]) says where a cart waits at the start. One cart per rider is the idea: a cart that comes in
// at full speed on a hold that still has a (left behind) cart in it pushes that one on, so punch abandoned carts (you get the item
// back, put it on any hold rail) or ride them on. Nothing stays stuck: every hold stops what comes in and the button sends it on.
// Rider: step into the cart (right click), press the button next to it, ride, the cart stops at the next hold.
//
// Cells that must stay open: stairs, hall, every rail cell and the 3x4 tunnel around it (see route()).
// Walls, floor and ceiling are always placed around everything that is carved, rock or not, so water and caves stay out.
// Powered rails never touch the hold rail (plain rails on both sides), or the hold would be powered all the time.

const DIR = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
const OPP = { north: 'south', south: 'north', east: 'west', west: 'east' };
const nameOf = (dx, dz) => (dx > 0 ? 'east' : dx < 0 ? 'west' : dz > 0 ? 'south' : 'north');
const mc = b => (b.includes(':') ? b : `minecraft:${b}`);

function layout(stations, depth) {
    if (!Array.isArray(stations) || stations.length < 2) throw new Error('subway: needs at least 2 stations');
    const st = stations.map((s, i) => {
        const side = s.side || 'south';
        if (side !== 'north' && side !== 'south') throw new Error(`subway: side of ${s.name} must be north or south`);
        const dz = side === 'south' ? 1 : -1;
        return { ...s, i, side, dz, g: s.y, py: s.y - depth, cx: s.x + 4, cz: s.z + dz * (depth + 6) };
    });
    const sx = Math.sign(st[st.length - 1].cx - st[0].cx) || 1;
    st.forEach(s => { s.cu = sx * s.cx; s.cv = sx * s.cz; s.vf = s.cv - 3; s.vb = s.cv + 3; });
    for (let i = 0; i + 1 < st.length; i++) if (st[i + 1].cu - st[i].cu < 40) throw new Error('subway: stations must follow each other along x, at least 40 blocks apart');

    // ---- the loop, in a frame (u, v) = sx * (x, z) in which the line runs toward +u, forward lane north (small v)
    const loop = [];
    const push = (u, v, y, e) => loop.push({ u, v, y, ...e });
    const hall = (s, lane) => {
        const dir = lane === 'f' ? 1 : -1, v = lane === 'f' ? s.vf : s.vb;
        for (let t = -8; t <= 8; t++) push(s.cu + dir * t, v, t < -1 ? s.py + 2 : t === -1 ? s.py + 1 : s.py, { st: s.i, lane, t, hall: true, hold: t === 0, brake: t === -1 });
    };
    const poly = (pts, kind) => { // unit steps along the corners, without the first and the last cell
        const out = [];
        for (let k = 0; k + 1 < pts.length; k++) {
            const [a, b] = [pts[k], pts[k + 1]], n = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
            for (let j = k === 0 ? 0 : 1; j <= n; j++) out.push([a[0] + Math.sign(b[0] - a[0]) * j, a[1] + Math.sign(b[1] - a[1]) * j]);
        }
        out.slice(1, -1).forEach(([u, v]) => push(u, v, null, { kind }));
    };
    const n = st.length;
    for (let i = 0; i < n; i++) {
        hall(st[i], 'f');
        if (i + 1 < n) {
            const A = st[i], B = st[i + 1], xm = Math.round((A.cu + B.cu) / 2);
            poly([[A.cu + 8, A.vf], [xm, A.vf], [xm, B.vf], [B.cu - 8, B.vf]], 'conn');
        }
    }
    const L = st[n - 1], F = st[0];
    poly([[L.cu + 8, L.vf], [L.cu + 12, L.vf], [L.cu + 12, L.vb], [L.cu + 8, L.vb]], 'turn');
    for (let i = n - 1; i >= 0; i--) {
        hall(st[i], 'b');
        if (i > 0) {
            const A = st[i], B = st[i - 1], xm = Math.round((A.cu + B.cu) / 2) - 5 * Math.sign(A.vf - B.vf);
            poly([[A.cu - 8, A.vb], [xm, A.vb], [xm, B.vb], [B.cu + 8, B.vb]], 'conn');
        }
    }
    poly([[F.cu - 8, F.vb], [F.cu - 12, F.vb], [F.cu - 12, F.vf], [F.cu - 8, F.vf]], 'turn');

    // heights of the cells between halls: one straight run is a slope
    const N = loop.length;
    for (let a = 0; a < N; a++) {
        if (loop[a].y === null) continue;
        let b = (a + 1) % N, len = 1;
        while (loop[b].y === null) { b = (b + 1) % N; len++; }
        if (len === 1) continue;
        const c = [loop[a]]; for (let j = 1; j <= len; j++) c.push(loop[(a + j) % N]);
        const m = len, yA = c[0].y, yB = c[m].y, k = Math.abs(yB - yA), sg = Math.sign(yB - yA);
        const straight = t => t > 0 && t < m && c[t].u - c[t - 1].u === c[t + 1].u - c[t].u && c[t].v - c[t - 1].v === c[t + 1].v - c[t].v;
        let t0 = k === 0 ? 0 : -1;
        for (let s = 2; k && s + k <= m - 2 && t0 < 0; s++) { let ok = true; for (let t = s - 1; t <= s + k + 1; t++) if (!straight(t)) { ok = false; break; } if (ok) t0 = s; }
        if (t0 < 0) throw new Error(`subway: no straight stretch long enough for a slope of ${k} blocks between stations (${m} rails)`);
        for (let t = 1; t < m; t++) c[t].y = t <= t0 ? yA : t >= t0 + k ? yB : yA + sg * (t - t0);
        a += m - 1;
    }
    loop.forEach(c => { c.x = sx * c.u; c.z = sx * c.v; });
    return { st, sx, loop, depth };
}

function carve(L) {
    const { st, loop, depth } = L;
    const closed = new Set(), open = new Set(), K = (x, y, z) => `${x},${y},${z}`;
    const box = (S, x0, x1, y0, y1, z0, z1) => { for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) S.add(K(x, y, z)); };
    for (const s of st) {
        box(closed, s.cx - 8, s.cx + 8, s.py, s.py + 5, s.cz - 5, s.cz + 5);
        for (let k = 1; k <= depth; k++) box(closed, s.x - 1, s.x + 1, s.g - k, s.g - k + 3, s.z + s.dz * k, s.z + s.dz * k);
        const ks = [s.z - s.dz * 3, s.z]; // pavilion rows from the back (k=-3) to k=0
        box(open, s.x - 2, s.x + 2, s.g, s.g + 2, Math.min(...ks), Math.max(...ks));
    }
    for (const c of loop) box(closed, c.x - 1, c.x + 1, c.y, c.y + 3, c.z - 1, c.z + 1);
    const shell = new Set();
    for (const key of closed) {
        const [x, y, z] = key.split(',').map(Number);
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
            const q = K(x + a, y + b, z + c);
            if (!closed.has(q) && !open.has(q)) shell.add(q);
        }
    }
    return { closed, open, shell };
}

const xyz = key => key.split(',').map(Number);

// What the tunnel needs, for a planner that wants to keep it out of basements.
export function route(stations, { depth = 12 } = {}) {
    const L = layout(stations, depth), { closed, open, shell } = carve(L);
    const cells = S => [...S].map(k => { const [x, y, z] = xyz(k); return { x, y, z }; });
    const all = [...closed, ...open, ...shell].map(xyz);
    const lo = i => Math.min(...all.map(p => p[i])), hi = i => Math.max(...all.map(p => p[i]));
    return {
        rails: L.loop.map(c => ({ x: c.x, y: c.y, z: c.z })), interior: cells(closed), shell: cells(shell),
        box: { x0: lo(0), y0: lo(1), z0: lo(2), x1: hi(0), y1: hi(1), z1: hi(2) },
    };
}

export function subway({ stations, depth = 12, palette = {}, carts = [0] } = {}) {
    const pal = { wall: 'quartz_bricks', floor: 'smooth_quartz', trim: 'chiseled_quartz_block', glass: 'glass', lamp: 'sea_lantern', stairs: 'quartz_stairs', slab: 'quartz_slab', ...palette };
    for (const k in pal) pal[k] = mc(pal[k]);
    const L = layout(stations, depth), { st, loop } = L, { closed, open, shell } = carve(L);
    const K = (x, y, z) => `${x},${y},${z}`;
    const P = [0, 1, 2, 3, 4, 5].map(() => new Map()); // shell+lamps, air, solids, rail supports, rails and stairs, buttons and signs
    const put = (ph, x, y, z, state, data) => P[ph].set(K(x, y, z), { x, y, z, state, ...(data ? { data } : {}) });
    const text = (...l) => `{front_text:{messages:[${[0, 1, 2, 3].map(i => `'{"text":"${(l[i] || '').replace(/["'\\]/g, '')}"}'`).join(',')}]}}`;

    for (const k of shell) { const [x, y, z] = xyz(k); put(0, x, y, z, pal.wall); }
    for (const k of closed) { const [x, y, z] = xyz(k); put(1, x, y, z, 'minecraft:air'); }
    for (const k of open) { const [x, y, z] = xyz(k); put(1, x, y, z, 'minecraft:air'); }

    // rails
    const N = loop.length, entities = [];
    const dirTo = (a, b) => nameOf(Math.sign(b.x - a.x), Math.sign(b.z - a.z));
    loop.forEach((c, i) => {
        const p = loop[(i + N - 1) % N], q = loop[(i + 1) % N];
        const dp = dirTo(c, p), dq = dirTo(c, q);
        let shape, slope = false;
        if (q.y > c.y) { shape = `ascending_${dq}`; slope = true; }
        else if (p.y > c.y) { shape = `ascending_${dp}`; slope = true; }
        else if (dp === OPP[dq]) shape = dp === 'east' || dp === 'west' ? 'east_west' : 'north_south';
        else { const v = [dp, dq].find(d => d === 'north' || d === 'south'), h = [dp, dq].find(d => d === 'east' || d === 'west'); shape = `${v}_${h}`; }
        c.corner = !slope && dp !== OPP[dq];
        const flatOk = !slope && !c.corner;
        let powered = false;
        if (!c.hold && !c.brake) {
            if (slope) powered = true;
            else if (flatOk && c.hall) powered = c.t >= 2;
            else if (flatOk && c.kind === 'conn') powered = true;
        }
        c.powered = powered;
        if (powered) { put(3, c.x, c.y - 1, c.z, 'minecraft:redstone_block'); put(4, c.x, c.y, c.z, `minecraft:powered_rail[shape=${shape},powered=true]`); }
        else {
            put(3, c.x, c.y - 1, c.z, pal.floor);
            put(4, c.x, c.y, c.z, c.hold || c.brake ? `minecraft:powered_rail[shape=${shape},powered=false]` : `minecraft:rail[shape=${shape}]`);
        }
        if (c.hold) c.shape = shape;
        if (i % 5 === 2) put(0, c.x, c.y + 4, c.z, pal.lamp); // light in the tunnel ceiling
    });

    for (const s of st) {
        const { cx, cz, py, g, dz, x, z } = s, next = st[s.i + 1], prev = st[s.i - 1];
        // hall floor, walls get their sign
        for (let hx = cx - 8; hx <= cx + 8; hx++) for (let hz = cz - 5; hz <= cz + 5; hz++) put(2, hx, py - 1, hz, pal.floor);
        for (let hx = cx - 8; hx <= cx + 8; hx++) for (const e of [-2, 2]) put(2, hx, py - 1, cz + e, pal.trim); // platform edges
        for (const a of [-6, -2, 2, 6]) for (const b of [-3, 0, 3]) put(0, cx + a, py + 6, cz + b, pal.lamp);
        for (const a of [-5, 5]) {
            put(5, cx + a, py + 3, cz - 5, 'minecraft:oak_wall_sign[facing=south]', text('Station', s.name));
            put(5, cx + a, py + 3, cz + 5, 'minecraft:oak_wall_sign[facing=north]', text('Station', s.name));
        }
        // the two holds, with pillars and buttons
        for (const lane of ['f', 'b']) {
            const c = loop.find(q => q.st === s.i && q.lane === lane && q.hold);
            // pre-hold rails sit one block higher, on a bed
            loop.filter(q => q.st === s.i && q.lane === lane && q.t < 0).forEach(q => { for (let y = py; y < q.y; y++) put(3, q.x, y, q.z, pal.floor); });
            const label = lane === 'f' ? (next ? next.name : `${s.name} (return line)`) : (prev ? prev.name : `${s.name} (line start)`);
            for (const side of [1, -1]) {
                const pz = c.z + side, bz = c.z + 2 * side, face = side > 0 ? 'south' : 'north';
                put(2, c.x, c.y, pz, pal.wall); put(2, c.x, c.y + 1, pz, pal.wall);
                put(5, c.x, c.y, bz, `minecraft:oak_button[face=wall,facing=${face},powered=false]`);
                put(5, c.x, c.y + 1, bz, `minecraft:oak_wall_sign[facing=${face}]`, text('Button: go', 'Next stop:', label));
            }
            c.label = label;
        }
        // pavilion
        const k = d => z + dz * d;
        for (let a = -2; a <= 2; a++) for (let d = -3; d <= 0; d++) { put(2, x + a, g - 1, k(d), pal.floor); put(2, x + a, g + 3, k(d), pal.wall); }
        for (const a of [-2, 2]) for (const d of [-3, 0]) for (let y = g; y <= g + 2; y++) put(2, x + a, y, k(d), pal.wall);
        for (let a = -1; a <= 1; a++) for (let y = g; y <= g + 2; y++) put(2, x + a, y, k(-3), y === g + 2 ? pal.glass : pal.wall);
        for (const a of [-2, 2]) for (let d = -2; d <= -1; d++) put(2, x + a, g + 2, k(d), pal.glass);
        put(0, x, g + 3, k(-1), pal.lamp);
        put(5, x, g + 1, k(-2), `minecraft:oak_wall_sign[facing=${dz > 0 ? 'south' : 'north'}]`, text('Subway', s.name, 'Stairs down'));
        // stairs, 3 wide, facing up toward the pavilion
        for (let d = 1; d <= depth; d++) {
            for (let a = -1; a <= 1; a++) put(4, x + a, g - d, k(d), `${pal.stairs}[facing=${dz > 0 ? 'north' : 'south'},half=bottom,shape=straight]`);
            if (d % 3 === 0) put(0, x, g - d + 4, k(d), pal.lamp);
        }
    }

    // carts: indexes into `holds` (0 = first station forward lane, 1 = second station forward, ... n = last station back lane). Default: one cart at the first station.
    loop.filter(c => c.hold).forEach((c, h) => { if (carts.includes(h)) entities.push({ x: c.x, y: c.y, z: c.z, summon: 'minecraft:minecart' }); });
    const order = [];
    P.forEach(m => order.push(...[...m.values()].sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x)));
    // a later phase replaces an earlier cell at the same spot
    const last = new Map(); order.forEach(c => last.set(K(c.x, c.y, c.z), c));
    const final = [], seen = new Set();
    for (const c of order) { const key = K(c.x, c.y, c.z); if (last.get(key) === c && !seen.has(key)) { seen.add(key); final.push(c); } }

    const lo = i => Math.min(...final.map(c => [c.x, c.y, c.z][i])), hi = i => Math.max(...final.map(c => [c.x, c.y, c.z][i]));
    const bx = { x0: lo(0), y0: lo(1), z0: lo(2), x1: hi(0), y1: hi(1), z1: hi(2) };
    const first = st[0], lastS = st[st.length - 1];
    return {
        name: 'Subway',
        size: [bx.x1 - bx.x0 + 1, bx.y1 - bx.y0 + 1, bx.z1 - bx.z0 + 1],
        front: st[0].side,
        box: bx,
        cells: final,
        ports: { in: [first.x, first.g, first.z], out: [lastS.x, lastS.g, lastS.z] },
        entities,
        stations: st.map(s => ({ name: s.name, entrance: [s.x, s.g, s.z], hall: [s.cx, s.py, s.cz] })),
        holds: loop.filter(c => c.hold).map(c => ({ station: st[c.st].name, lane: c.lane, x: c.x, y: c.y, z: c.z, next: c.label })),
        use: 'Walk down the stairs of the pavilion to the platform, step into the waiting minecart (right click), press the oak button next to it. '
            + 'The cart rides to the next station and stops by itself; press the button again to go on. After the last station it turns round and comes back. '
            + 'If a cart is queued behind another, press the button at the front one.',
    };
}
