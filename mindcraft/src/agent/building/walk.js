// Where a person can stand and walk in a piece of the world, also up stairs and ladders and through doors. Reads a Land,
// changes nothing. Paths come out as straight legs, checked against the real shape of every block on the way.
const DOOR = /(?<!trap)door$|fence_gate$/, CLIMB = /^(ladder|vine|scaffolding)$/, NEVER = /^(water|lava|fire|soul_fire|campfire|soul_campfire|cactus|magma_block|sweet_berry_bush|powder_snow|cobweb|lily_pad|wither_rose|bubble_column|kelp|seagrass|.*_bed)$/;
const TOUCHY = /pressure_plate$|^tripwire$|rail$|^(wheat|carrots|potatoes|beetroots|melon_stem|pumpkin_stem|nether_wart)$/; // a step on these sets something off or tramples it
const LO = 0.2, HI = 0.8, TALL = 1.9; // half a block wide in the middle of the square
export const SIDES = [[0, -1, 'north', 180], [1, 0, 'east', -90], [0, 1, 'south', 0], [-1, 0, 'west', 90]];
const STEPS = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]];

export class Walk {
    // `within(x, z)` -> may people go there at all
    constructor(land, { y0 = 45, y1 = 190 } = {}) {
        Object.assign(this, { land, y0, y1, kinds: new Map(), id: new Map(), nodes: [], links: [] });
        for (let x = land.x0 + 1; x < land.x0 + land.size - 1; x++) for (let z = land.z0 + 1; z < land.z0 + land.size - 1; z++) for (let y = y0; y < y1; y++) {
            const f = this.stand(x, y, z);
            if (f !== null) { this.id.set(this.key(x, y, z), this.nodes.length); this.nodes.push({ x, y, z, h: y + f, door: DOOR.test(land.name(x, y, z) || ''), climb: CLIMB.test(land.name(x, y, z) || ''), touchy: TOUCHY.test(land.name(x, y, z) || '') || land.name(x, y - 1, z) === 'farmland' }); }
        }
        for (const n of this.nodes) this.links.push(this.around(n));
    }
    key(x, y, z) { return ((x - this.land.x0) * this.land.size + z - this.land.z0) * 256 + y; }
    at(x, y, z) { const i = this.id.get(this.key(x, y, z)); return i === undefined ? -1 : i; }
    kind(x, y, z) {
        const id = this.land.at(x, y, z);
        let k = this.kinds.get(id);
        if (!k) { const b = id ? this.land.Block.fromStateId(id, 0) : null, name = b?.name || 'air', open = DOOR.test(name); k = { name, boxes: !b || open ? [] : b.shapes || [], never: NEVER.test(name), climb: CLIMB.test(name) }; this.kinds.set(id, k); }
        return k;
    }
    // how high the feet are above the floor of this square, or null
    stand(x, y, z) {
        const k = this.kind(x, y, z);
        if (k.never) return null;
        const mid = b => b[0] < HI && b[3] > LO && b[2] < HI && b[5] > LO;
        let f = 0;
        for (const b of k.boxes) if (mid(b)) { if (b[1] > 0.01 || b[4] > 0.51) return null; f = Math.max(f, b[4]); }
        if (!f) {
            const under = this.kind(x, y - 1, z);
            let t = 0;
            for (const b of under.boxes) if (mid(b)) t = Math.max(t, b[4]);
            if (under.never && !/_bed$/.test(under.name) || /_bed$/.test(under.name)) return null;
            if (t > 1.01) return null;
            if (t > 0.85) f = t - 1; else if (!k.climb && !under.climb) return null;
        }
        return this.free(x + LO, x + HI, z + LO, z + HI, y + f + 0.05, y + f + TALL, f > 0.01 ? [x, y, z] : null) ? f : null;
    }
    // nothing solid in that room
    free(ax, bx, az, bz, ay, by, floor = null) {
        for (let x = Math.floor(ax); x <= Math.floor(bx - 1e-6); x++) for (let z = Math.floor(az); z <= Math.floor(bz - 1e-6); z++) for (let y = Math.floor(ay) - 1; y <= Math.floor(by - 1e-6); y++) {
            const k = this.kind(x, y, z);
            if (k.never && y >= Math.floor(ay) && !/_bed$/.test(k.name)) return false;
            for (const b of k.boxes) if (x + b[0] < bx - 1e-6 && x + b[3] > ax + 1e-6 && z + b[2] < bz - 1e-6 && z + b[5] > az + 1e-6 && y + b[1] < by - 1e-6 && y + b[4] > ay + 1e-6 && !(floor && x === floor[0] && y === floor[1] && z === floor[2] && y + b[4] <= ay)) return false;
        }
        return true;
    }
    around(n) {
        const out = [];
        for (const [dx, dz] of STEPS) for (const dy of [0, 1, -1]) {
            const j = this.at(n.x + dx, n.y + dy, n.z + dz);
            if (j < 0) continue;
            const m = this.nodes[j];
            if (Math.abs(m.h - n.h) > 1.1) continue;
            if (dx && dz && (dy || n.door || m.door || Math.abs(m.h - n.h) > 0.2 || this.at(n.x + dx, n.y, n.z) < 0 || this.at(n.x, n.y, n.z + dz) < 0 || this.nodes[this.at(n.x + dx, n.y, n.z)].door || this.nodes[this.at(n.x, n.y, n.z + dz)].door)) continue;
            const h = Math.max(n.h, m.h) + 0.05, ax = Math.min(n.x, m.x) + (dx ? 0.5 : LO), bx = Math.max(n.x, m.x) + (dx ? 0.5 : HI), az = Math.min(n.z, m.z) + (dz ? 0.5 : LO), bz = Math.max(n.z, m.z) + (dz ? 0.5 : HI);
            if (this.free(ax, bx, az, bz, h, h + TALL - 0.1)) out.push([j, Math.hypot(dx, dz) + Math.abs(dy) * 0.4 + (n.door || m.door ? 0.6 : 0) + (n.touchy || m.touchy ? 6 : 0)]);
        }
        if (n.climb) for (const dy of [1, -1]) { const j = this.at(n.x, n.y + dy, n.z); if (j >= 0 && (dy > 0 || this.nodes[j].climb)) out.push([j, 1.8]); }
        else { const j = this.at(n.x, n.y - 1, n.z); if (j >= 0 && this.nodes[j].climb) out.push([j, 1.8]); }
        return out;
    }
    // how far everything is from `from`; `fare(node, i)` makes squares dearer, Infinity closes them
    flood(from, { fare = () => 1, until = null } = {}) {
        const dist = new Float64Array(this.nodes.length).fill(Infinity), back = new Int32Array(this.nodes.length).fill(-1), heap = [], open = until && new Set(until);
        const push = (d, i) => { heap.push([d, i]); let k = heap.length - 1; while (k) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
        const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { let c = 2 * k + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[k][0] <= heap[c][0]) break; [heap[k], heap[c]] = [heap[c], heap[k]]; k = c; } } return top; };
        for (const i of [].concat(from)) { dist[i] = 0; push(0, i); }
        while (heap.length) {
            const [d, i] = pop();
            if (d > dist[i]) continue;
            if (open && open.delete(i) && !open.size) break;
            for (const [j, c] of this.links[i]) { const f = fare(this.nodes[j], j); if (f === Infinity) continue; const e = d + c * f; if (e < dist[j] - 1e-4) { dist[j] = e; back[j] = i; push(e, j); } }
        }
        return { dist, back, path: i => { if (dist[i] === Infinity) return null; const p = [i]; while (back[i] >= 0) p.push(i = back[i]); return p; } }; // from i to where it started
    }
    // a straight walk over level ground, wide enough all the way
    straight(a, b) {
        const n = this.nodes[a], m = this.nodes[b];
        if (n.y !== m.y || Math.abs(n.h - m.h) > 0.15) return false;
        const dx = m.x - n.x, dz = m.z - n.z, L = Math.hypot(dx, dz), k = Math.ceil(L * 4), side = [-dz / L * 0.32, dx / L * 0.32];
        for (let s = 0; s <= k; s++) for (const w of [-1, 0, 1]) {
            const j = this.at(Math.floor(n.x + 0.5 + dx * s / k + side[0] * w), n.y, Math.floor(n.z + 0.5 + dz * s / k + side[1] * w)), q = j < 0 ? null : this.nodes[j];
            if (!q || q.door || q.touchy || Math.abs(q.h - n.h) > 0.15) return false;
        }
        return true;
    }
    // the corners of a path: [{ x, y, z }] in the middle of the squares, doors kept as points of their own
    legs(path) {
        const out = [path[0]], p = path.map(i => this.nodes[i]);
        for (let i = 0; i < path.length - 1;) {
            let j = i + 1;
            const flat = k => p[k].y === p[i].y && Math.abs(p[k].h - p[i].h) < 0.15;
            if (!p[i].door && flat(j) && !p[j].door) { for (let k = i + 2; k < path.length && k < i + 60 && flat(k) && !p[k].door; k++) if (this.straight(path[i], path[k])) j = k; } else if (!p[i].door) { // stairs: on as long as it goes on the same way
                const d = [p[j].x - p[i].x, p[j].h - p[i].h, p[j].z - p[i].z];
                while (j + 1 < path.length && !p[j].door && Math.abs(d[1]) > 0.15 && [p[j + 1].x - p[j].x, p[j + 1].h - p[j].h, p[j + 1].z - p[j].z].every((v, n) => Math.abs(v - d[n]) < 0.07)) j++;
            }
            out.push(path[j]);
            i = j;
        }
        const at = i => { const n = this.nodes[i]; return { x: n.x + 0.5, y: n.h, z: n.z + 0.5, door: n.door ? [n.x, n.y, n.z] : null, climb: n.climb }; }, way = [at(out[0])];
        for (let k = 1; k < out.length; k++) { // a whole block up or down that is no stair: to the edge, up, and on, not through the corner
            const a = at(out[k - 1]), b = at(out[k]), d = b.y - a.y, L = Math.hypot(b.x - a.x, b.z - a.z), top = d > 0 ? b : a;
            if (Math.abs(d) > 0.6 && L > 0.5 && L < 1.5 && !/_stairs$/.test(this.land.name(Math.floor(top.x), Math.round(top.y) - 1, Math.floor(top.z)) || '')) { const f = (d > 0 ? 0.18 : 0.82), e = { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, door: null }; way.push({ ...e, y: a.y }, { ...e, y: b.y }); }
            way.push(b);
        }
        return way;
    }
}
