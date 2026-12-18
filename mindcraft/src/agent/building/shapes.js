// Anything that is not a house: ships, statues, bridges, dragons. A model writes a short program of shapes, one per line,
// and this turns it into blocks. No code of the model is ever run, only these words and plain arithmetic.
const DIRS = ['north', 'east', 'south', 'west'], FLIP = { x: { east: 'west', west: 'east' }, z: { north: 'south', south: 'north' } };
const MOST = 60000;

export const WORDS = `One shape per line. Coordinates: x to the east, y up, z to the south, whole blocks. y=0 is the ground (the layer people walk on), y=1 the first layer above it, below 0 is digging.
set x y z BLOCK
box x1 y1 z1 x2 y2 z2 BLOCK            solid
shell x1 y1 z1 x2 y2 z2 BLOCK          box that is empty inside (its inside becomes air)
walls x1 y1 z1 x2 y2 z2 BLOCK          only the four sides
line x1 y1 z1 x2 y2 z2 r BLOCK         a bar of thickness r (0 = one block), any direction
ball x y z rx ry rz BLOCK              ellipsoid; "bowl" instead of "ball" is only its skin
cone x z y1 y2 r1 r2 BLOCK             round, radius r1 at y1 to r2 at y2; "pipe" is only its skin
poly AXIS a1 a2 BLOCK u,v u,v u,v ...  a flat outline of 3 or more corners, thick from a1 to a2 along AXIS. AXIS y: corners x,z. AXIS x: corners z,y. AXIS z: corners x,y. For sails, wings, fins, gables, odd floors
loft AXIS BLOCK p:c,y,rc,ry p:c,y,rc,ry ...   a body along AXIS (x or z): at position p an oval with its middle at c,y and half width rc, half height ry; smooth in between. "lofthull" keeps only the half below y, "loftskin" is hollow. For hulls, bodies, necks, tails
window x1 y1 z1 x2 y2 z2 BLOCK         a window in a wall that stands already: opens it through its whole depth and puts the glass in the middle, only where there is wall
for i FROM TO STEP ... end             repeats the lines in between; i can be used in any number
mirror x C ... end                     the lines in between, and once more mirrored at x=C (or z)
Numbers may be arithmetic without spaces: 3+i*2, (10-i)/2. A later line replaces an earlier one, and BLOCK air cuts away. # starts a comment.
BLOCK is a Minecraft 1.21 block name, with states where they matter: oak_stairs[facing=east,half=top], oak_log[axis=x], oak_slab[half=top], oak_trapdoor[facing=north,open=true], lantern. stone|andesite|cobblestone mixes them at random.`;

function number(text, vars) { // + - * / ( ) numbers and loop letters
    const t = text.match(/\d+\.?\d*|\.\d+|[a-z]+|[-+*/()]/gi) || [];
    if (t.join('') !== text) throw new Error(`"${text}" is not a number`);
    let i = 0;
    const atom = () => {
        const k = t[i++];
        if (k === '-') return -atom();
        if (k === '+') return atom();
        if (k === '(') { const v = sum(); if (t[i++] !== ')') throw new Error(`"${text}": a bracket is missing`); return v; }
        if (/^[\d.]/.test(k || '')) return Number(k);
        if (k in vars) return vars[k];
        throw new Error(`"${text}": ${k ?? 'something'} is unknown`);
    };
    const product = () => { let v = atom(); while (t[i] === '*' || t[i] === '/') v = t[i++] === '*' ? v * atom() : v / atom(); return v; };
    const sum = () => { let v = product(); while (t[i] === '+' || t[i] === '-') v = t[i++] === '+' ? v + product() : v - product(); return v; };
    const v = sum();
    if (i < t.length || !Number.isFinite(v)) throw new Error(`"${text}" is not a number`);
    return v;
}

// -> { cells: [{ x, y, z, block, facing?, half?, axis?, open? }], problems: [text] }. `room` = [width, height, depth], x and z from 0
export function shapes(text, { isBlock = () => true, room = null, deep = 12 } = {}) {
    const cells = new Map(), problems = new Set(), lines = text.split('\n').map(l => l.replace(/#.*/, '').trim().replace(/\s+/g, ' ')), kinds = new Map();
    let work = 0, seed = 7, outside = 0;
    const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const kind = word => {
        if (!kinds.has(word)) {
            const list = word.split(/\|(?![^[]*\])/).map(w => {
                const [, n, s = ''] = w.match(/^(?:minecraft:)?([a-z_0-9]+)(?:\[([^\]]*)\])?$/) || [], p = Object.fromEntries(s.split(',').filter(Boolean).map(e => e.split('=').map(q => q.trim())));
                if (!n || (n !== 'air' && !isBlock(n))) throw new Error(`there is no block "${w}"`);
                const half = p.half || (/^(top|bottom)$/.test(p.type || '') ? p.type : undefined);
                return { block: n, ...(DIRS.includes(p.facing) && { facing: p.facing }), ...(half && { half: { upper: 'top', lower: 'bottom' }[half] || half }), ...(p.axis && { axis: p.axis }), ...(p.open === 'true' && { open: true }) };
            });
            kinds.set(word, list);
        }
        return kinds.get(word);
    };
    const run = (from, to, vars, mirrors) => {
        for (let i = from; i < to; i++) {
            const l = lines[i];
            if (!l) continue;
            const w = l.split(' '), op = w[0].toLowerCase();
            if (op === 'end') continue;
            let close = i;
            if (op === 'for' || op === 'mirror') {
                for (let depth = 1; depth && ++close < to;) { const q = lines[close].split(' ')[0].toLowerCase(); if (q === 'for' || q === 'mirror') depth++; else if (q === 'end') depth--; }
            }
            try {
                const n = k => number(w[k] ?? '', vars), r = k => Math.round(n(k));
                if (op === 'for') {
                    const a = n(2), b = n(3), s = w[4] ? n(4) : 1;
                    if (!/^[a-z]+$/i.test(w[1]) || !s || Math.abs((b - a) / s) > 500) throw new Error('this loop does not work');
                    for (let v = a; s > 0 ? v <= b + 1e-9 : v >= b - 1e-9; v += s) run(i + 1, close, { ...vars, [w[1]]: v }, mirrors);
                } else if (op === 'mirror') {
                    if (!/^[xz]$/.test(w[1])) throw new Error('mirror needs x or z');
                    run(i + 1, close, vars, mirrors);
                    run(i + 1, close, vars, [{ axis: w[1], at: n(2) }, ...mirrors]);
                } else shape(op, w, n, r, vars, mirrors);
            } catch (err) { if (/too many/.test(err.message)) throw err; if (problems.size < 12) problems.add(`line "${l.slice(0, 90)}": ${err.message}`); }
            i = close;
        }
    };
    const shape = (op, w, n, r, vars, mirrors) => {
        let what, pane = null;
        const put = (x, y, z) => {
            if (++work > 3e6) throw new Error('too many blocks');
            let q = what.length > 1 ? what[Math.floor(rand() * what.length)] : what[0];
            const glass = pane ? pane(x, y, z) : true;
            for (const m of mirrors) { if (m.axis === 'x') x = Math.round(2 * m.at - x); else z = Math.round(2 * m.at - z); if (q.facing) q = { ...q, facing: FLIP[m.axis][q.facing] || q.facing }; }
            if (pane) { const old = cells.get(`${x},${y},${z}`); if (!old || old.block === 'air') return; if (!glass) q = { block: 'air' }; }
            if (room && (x < 0 || z < 0 || x >= room[0] || z >= room[2] || y > room[1] || y < -deep)) { outside++; return; }
            cells.set(`${x},${y},${z}`, { x, y, z, ...q });
        };
        const fill = (a, b, test) => { for (let x = Math.min(a[0], b[0]); x <= Math.max(a[0], b[0]); x++) for (let y = Math.min(a[1], b[1]); y <= Math.max(a[1], b[1]); y++) for (let z = Math.min(a[2], b[2]); z <= Math.max(a[2], b[2]); z++) { if (++work > 3e6) throw new Error('too many blocks'); if (!test || test(x, y, z)) put(x, y, z); } };
        const block = k => { if (!w[k]) throw new Error('the block is missing'); what = kind(w[k].toLowerCase()); };
        if (op === 'set') { block(4); put(r(1), r(2), r(3)); }
        else if (op === 'box' || op === 'shell' || op === 'walls') {
            const a = [r(1), r(2), r(3)], b = [r(4), r(5), r(6)], rim = (v, k) => v === a[k] || v === b[k];
            block(7);
            if (op === 'shell') { const mine = what; what = kind('air'); fill(a, b, (x, y, z) => !(rim(x, 0) || rim(y, 1) || rim(z, 2))); what = mine; }
            fill(a, b, op === 'box' ? null : (x, y, z) => rim(x, 0) || rim(z, 2) || (op === 'shell' && rim(y, 1)));
        } else if (op === 'window') {
            const a = [r(1), r(2), r(3)], b = [r(4), r(5), r(6)], k = Math.abs(a[0] - b[0]) < Math.abs(a[2] - b[2]) ? 0 : 2, mid = Math.round((a[k] + b[k]) / 2);
            block(7);
            if (Math.abs(a[k] - b[k]) > 5) throw new Error('a window is flat: x1 and x2, or z1 and z2, are the two faces of the wall');
            pane = (x, y, z) => (k ? z : x) === mid;
            const had = cells.size;
            let hit = 0;
            fill(a, b, (x, y, z) => { const c = cells.get(`${x},${y},${z}`); if (c && c.block !== 'air') hit++; return true; });
            if (!hit && had && !mirrors.length) throw new Error('there is no wall where this window should be');
        } else if (op === 'line') {
            const a = [n(1), n(2), n(3)], b = [n(4), n(5), n(6)], t = n(7), d = b.map((v, k) => v - a[k]), steps = Math.max(1, Math.ceil(Math.max(...d.map(Math.abs)) * (t > 0 ? 2 : 1)));
            block(8);
            for (let s = 0; s <= steps; s++) { const c = a.map((v, k) => v + d[k] * s / steps), m = c.map(Math.round), e = Math.ceil(t); if (t <= 0) put(...m); else fill(m.map(v => v - e), m.map(v => v + e), (x, y, z) => Math.hypot(x - c[0], y - c[1], z - c[2]) <= t + 0.3); }
        } else if (op === 'ball' || op === 'bowl') {
            const c = [n(1), n(2), n(3)], q = [n(4), n(5), n(6)].map(v => Math.max(0.5, v)), e = (x, y, z, l) => ((x - c[0]) / Math.max(0.4, q[0] + l)) ** 2 + ((y - c[1]) / Math.max(0.4, q[1] + l)) ** 2 + ((z - c[2]) / Math.max(0.4, q[2] + l)) ** 2 <= 1;
            block(7);
            fill(c.map((v, k) => Math.floor(v - q[k] - 1)), c.map((v, k) => Math.ceil(v + q[k] + 1)), (x, y, z) => e(x, y, z, 0.3) && (op === 'ball' || !e(x, y, z, -0.8)));
        } else if (op === 'cone' || op === 'pipe') {
            const [cx, cz] = [n(1), n(2)], y1 = r(3), y2 = r(4), r1 = n(5), r2 = n(6), big = Math.ceil(Math.max(r1, r2)) + 1;
            block(7);
            const at = y => r1 + (r2 - r1) * (y2 === y1 ? 0 : (y - y1) / (y2 - y1));
            fill([Math.floor(cx - big), y1, Math.floor(cz - big)], [Math.ceil(cx + big), y2, Math.ceil(cz + big)], (x, y, z) => { const d = Math.hypot(x - cx, z - cz), q = at(y); return d <= q + 0.3 && (op === 'cone' || d > q - 0.8); });
        } else if (op === 'poly') {
            const ax = w[1].toLowerCase(), a1 = r(2), a2 = r(3);
            block(4);
            const c = w.slice(5).filter(Boolean).map(p => p.split(',').map(v => number(v, vars)));
            if (!/^[xyz]$/.test(ax) || c.length < 3 || c.some(p => p.length !== 2)) throw new Error('poly AXIS a1 a2 BLOCK and three or more corners u,v');
            const inside = (u, v) => {
                let hit = false;
                for (let i = 0, j = c.length - 1; i < c.length; j = i++) {
                    const [ua, va] = c[i], [ub, vb] = c[j], l = Math.hypot(ub - ua, vb - va) || 1, s = Math.max(0, Math.min(1, ((u - ua) * (ub - ua) + (v - va) * (vb - va)) / (l * l)));
                    if (Math.hypot(u - ua - s * (ub - ua), v - va - s * (vb - va)) <= 0.5) return true; // on the edge
                    if ((va > v) !== (vb > v) && u < ((ub - ua) * (v - va)) / (vb - va) + ua) hit = !hit;
                }
                return hit;
            };
            const lo = [0, 1].map(k => Math.floor(Math.min(...c.map(p => p[k])))), hi = [0, 1].map(k => Math.ceil(Math.max(...c.map(p => p[k]))));
            if ((hi[0] - lo[0]) * (hi[1] - lo[1]) > 60000) throw new Error('this outline is too large');
            for (let u = lo[0]; u <= hi[0]; u++) for (let v = lo[1]; v <= hi[1]; v++) if (inside(u, v)) for (let a = Math.min(a1, a2); a <= Math.max(a1, a2); a++) ax === 'y' ? put(u, a, v) : ax === 'x' ? put(a, v, u) : put(u, v, a);
        } else if (/^loft(hull|skin)?$/.test(op)) {
            const ax = w[1].toLowerCase();
            block(2);
            const s = w.slice(3).filter(Boolean).map(p => { const [at, rest = ''] = p.split(':'); return [number(at, vars), ...rest.split(',').map(v => number(v, vars))]; }).sort((a, b) => a[0] - b[0]);
            if (!/^[xz]$/.test(ax) || s.length < 2 || s.some(p => p.length !== 5)) throw new Error('loft AXIS BLOCK and two or more places p:c,y,rc,ry, AXIS x or z');
            const smooth = t => t * t * (3 - 2 * t), at = p => { let k = 0; while (k < s.length - 2 && p > s[k + 1][0]) k++; const t = Math.max(0, Math.min(1, (p - s[k][0]) / (s[k + 1][0] - s[k][0] || 1))), q = s.length > 2 ? t : smooth(t); return [1, 2, 3, 4].map(j => s[k][j] + (s[k + 1][j] - s[k][j]) * q); };
            const oval = (p, c, y, l) => { const [mc, my, rc, ry] = at(p); return rc + l > 0 && ry + l > 0 && ((c - mc) / (rc + l)) ** 2 + ((y - my) / (ry + l)) ** 2 <= 1; }, in_ = (p, c, y) => p >= s[0][0] && p <= s.at(-1)[0] && oval(p, c, y, 0.4);
            for (let p = Math.ceil(s[0][0]); p <= s.at(-1)[0]; p++) {
                const [mc, my, rc, ry] = at(p);
                for (let c = Math.floor(mc - rc - 1); c <= Math.ceil(mc + rc + 1); c++) for (let y = Math.floor(my - ry - 1); y <= Math.ceil(my + ry + 1); y++) {
                    if (!in_(p, c, y) || (op === 'lofthull' && y > my + 0.5)) continue;
                    if (op === 'loftskin' && in_(p - 1, c, y) && in_(p + 1, c, y) && oval(p, c, y, -0.8)) continue;
                    ax === 'x' ? put(p, y, c) : put(c, y, p);
                }
            }
        } else throw new Error(`"${op}" is not one of the shapes`);
    };
    try { run(0, lines.length, {}, []); } catch (err) { problems.add(err.message); }
    const list = [...cells.values()].filter(c => c.block !== 'air' || c.y <= 0);
    if (outside > 40) problems.add(`${outside} blocks lie outside the space of ${room.join(' x ')} (x 0 to ${room[0] - 1}, z 0 to ${room[2] - 1}, y up to ${room[1]}) and were left out`);
    if (list.length > MOST) problems.add(`${list.length} blocks are too many, stay under ${MOST}`);
    return { cells: list, problems: [...problems] };
}

// what hangs in the air: groups that touch neither the ground nor the rest
export function loose(cells, floating = false) { // what floats stands on nothing, so there every loose piece counts
    const left = new Map(cells.filter(c => c.block !== 'air').map(c => [`${c.x},${c.y},${c.z}`, c])), groups = [];
    while (left.size) {
        const [k, first] = left.entries().next().value, todo = [first], group = [];
        left.delete(k);
        while (todo.length) { const c = todo.pop(); group.push(c); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let d = -1; d <= 1; d++) { const q = `${c.x + a},${c.y + b},${c.z + d}`, n = left.get(q); if (n) { left.delete(q); todo.push(n); } } }
        groups.push(group);
    }
    return groups.sort((a, b) => b.length - a.length).slice(1).filter(g => floating || !g.some(c => c.y <= 1));
}
