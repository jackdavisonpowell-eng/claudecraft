// A builder in creative mode: flies, places and breaks at once, needs no scaffolding and never runs out. It still builds in
// the order a person would (floor, frame, walls, roof) and works along from the last block, so it is good to watch.
import Vec3 from 'vec3';
import prismarineItem from 'prismarine-item';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const DIR = { north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] };
const OPPOSITE = { north: 'south', south: 'north', east: 'west', west: 'east' };
const YAW = { south: 0, west: 90, north: 180, east: 270 }; // as the server counts them
const AIR = /^(cave_|void_)?air$/;
const SOFT = /^(short_grass|tall_grass|fern|large_fern|dead_bush|vine|water|seagrass|tall_seagrass|bush)$/; // a block can be put straight into these
const REACH = 5.3;
const around = a => Math.atan2(Math.sin(a), Math.cos(a));
const id = p => `${p.x},${p.y},${p.z}`;
const ITEMS = { bed: 'red_bed', water: 'water_bucket', wheat: 'wheat_seeds', carrots: 'carrot', potatoes: 'potato', beetroots: 'beetroot_seeds' };
const itemOf = block => ITEMS[block] || block.replace('wall_torch', 'torch').replace('wall_banner', 'banner');
const CROP = /^(wheat|carrots|potatoes|beetroots)$/;

// is the block in the world the one the plan wants, turned the right way?
// past the throttle the survival bots have: one packet held back turns the next block the wrong way
const send = (bot, name, data) => (bot._client.writeNow || bot._client.write).call(bot._client, name, data);

export function right(b, w) {
    if (!b) return false;
    if (w.block === 'air') return AIR.test(b.name);
    if (w.any && b.boundingBox === 'block' && !/leaves|log$|water/.test(b.name)) return true;
    if (b.name !== w.block && !(w.block === 'dirt_path' && b.name === 'dirt') && !(w.block === 'farmland' && b.name === 'dirt') && !(w.block === 'bed' && /_bed$/.test(b.name)) && !(w.block === 'dirt' && b.name === 'grass_block') && !(w.block === 'grass_block' && b.name === 'dirt') && !(w.block === 'torch' && b.name === 'wall_torch')) return false;
    if (!w.facing && !w.half && !w.axis && !w.open) return true;
    const p = b.getProperties();
    if (w.axis && p.axis && p.axis !== w.axis) return false;
    if (/stairs$/.test(w.block) && (p.facing !== w.facing || p.half !== (w.half || 'bottom'))) return false;
    if (/slab$/.test(w.block) && p.type !== 'double' && p.type !== (w.half || 'bottom')) return false;
    if (/trapdoor$/.test(w.block) && (p.facing !== w.facing || String(p.open) !== String(!!w.open))) return false;
    return true;
}

export class Flyer {
    // rate: blocks per second. 8 is a fast human, 20 is a time lapse
    constructor(bot, { rate = 10, log = () => {} } = {}) {
        Object.assign(this, { bot, rate, log, hotbar: new Array(9).fill(null), used: new Array(9).fill(0), slot: -1, seq: 1, clock: 0, last: null, placed: 0, broken: 0, patience: 12000 });
        this.Item = prismarineItem(bot.registry);
        bot.physicsEnabled = false;
        bot._client.write('abilities', { flags: 2 });
        bot.on('spawn', () => { bot._client.write('abilities', { flags: 2 }); });
    }

    eye() { return this.bot.entity.position.offset(0, 1.62, 0); }
    air(x, y, z) { const b = this.bot.blockAt(new Vec3(Math.floor(x), Math.floor(y), Math.floor(z))); return !b || b.boundingBox === 'empty'; }
    fits(p) { for (const dx of [-0.3, 0.3]) for (const dz of [-0.3, 0.3]) for (const dy of [0, 1, 1.75]) if (!this.air(p.x + dx, p.y + dy, p.z + dz)) return false; return true; }
    near(p) { return this.eye().distanceTo(p.offset(0.5, 0.5, 0.5)) <= REACH; }

    hold(block) {
        const name = itemOf(block), kind = this.bot.registry.itemsByName[name];
        if (!kind) return false;
        let n = this.hotbar.indexOf(name);
        if (n < 0) {
            n = this.used.indexOf(Math.min(...this.used)); // the one not touched for longest
            this.hotbar[n] = name;
            const item = new this.Item(kind.id, 1);
            this.bot._client.write('set_creative_slot', { slot: 36 + n, item: this.Item.toNotch(item) });
            this.bot.inventory.updateSlot?.(36 + n, item);
        }
        this.used[n] = ++this.clock;
        if (n !== this.slot) { this.slot = n; this.bot.setQuickBarSlot(n); }
        return true;
    }

    look(p, most = 0.5) {
        const e = this.bot.entity, d = p.offset(0.5, 0.5, 0.5).minus(this.eye());
        const yaw = Math.atan2(-d.x, -d.z), pitch = Math.atan2(d.y, Math.hypot(d.x, d.z)), dy = around(yaw - e.yaw), dp = pitch - e.pitch;
        this.bot.look(e.yaw + Math.max(-most, Math.min(most, dy)), e.pitch + Math.max(-most, Math.min(most, dp)), true).catch(() => {});
    }

    turnFor(yaw, pitch) { send(this.bot, 'look', { yaw, pitch, onGround: false, flags: { onGround: false, hasHorizontalCollision: false } }); }
    turnBack() { const e = this.bot.entity; this.turnFor(180 - e.yaw * 180 / Math.PI, -e.pitch * 180 / Math.PI); }

    // In creative the server accepts a click on the empty space itself, so nothing needs something to lean on.
    put(w) {
        const bot = this.bot, { x, y, z } = w.pos;
        if (w.block === 'air') return this.break(w.pos);
        const now = bot.blockAt(w.pos);
        if (now && !AIR.test(now.name) && !SOFT.test(now.name)) { this.break(w.pos); }
        if (/_door$/.test(w.block)) { const over = w.pos.offset(0, 1, 0), b = bot.blockAt(over); if (b && !AIR.test(b.name) && b.name !== w.block) this.break(over); } // hillside where its top half goes
        if (!this.hold(w.block)) return;
        let face = 1, cy = 0.2, yaw = null, pitch = 0, at = { x, y, z };
        if (w.axis) face = w.axis === 'x' ? 5 : w.axis === 'z' ? 3 : 1;
        if (w.half === 'top') { face = 0; cy = 0.9; }
        if (/wall_torch$|wall_banner$|^ladder$/.test(w.block)) { // clicked on the wall behind it
            const d = DIR[OPPOSITE[w.facing]];
            if (!d) return; // hangs on nothing
            at = { x: x + d[0], y, z: z + d[2] };
            face = { north: 2, south: 3, west: 4, east: 5 }[w.facing];
            cy = 0.5;
            yaw = YAW[OPPOSITE[w.facing]];
        } else if (/trapdoor$/.test(w.block)) yaw = YAW[OPPOSITE[w.facing]];
        else if (w.facing) yaw = YAW[/chest$|furnace$|smoker|barrel|lectern|stonecutter|loom|carved_pumpkin|jack_o|bee|campfire|anvil/.test(w.block) ? OPPOSITE[w.facing] : w.facing];
        if (w.block === 'lantern' && w.half === 'top') pitch = -90;
        if (yaw !== null || pitch) this.turnFor(yaw ?? 0, pitch);
        bot._client.write('arm_animation', { hand: 0 });
        bot._client.write('block_place', { location: at, direction: face, hand: 0, cursorX: 0.5, cursorY: cy, cursorZ: 0.5, insideBlock: false, sequence: this.seq++, worldBorderHit: false });
        if (w.open) bot._client.write('block_place', { location: { x, y, z }, direction: 1, hand: 0, cursorX: 0.5, cursorY: 0.5, cursorZ: 0.5, insideBlock: false, sequence: this.seq++, worldBorderHit: false });
        if (yaw !== null || pitch) this.turnBack();
        this.placed++;
        if (CROP.test(w.block) && this.hold('bone_meal')) for (let k = 0; k < 3; k++) bot._client.write('block_place', { location: { x, y, z }, direction: 1, hand: 0, cursorX: 0.5, cursorY: 0.1, cursorZ: 0.5, insideBlock: false, sequence: this.seq++, worldBorderHit: false });
    }

    // a bucket goes where the player looks, so stand right above and look down
    async pour(p) {
        const bot = this.bot, now = bot.blockAt(p), e = bot.entity.position;
        if (now && !AIR.test(now.name) && !SOFT.test(now.name)) this.break(p);
        this.hold('water');
        await sleep(120);
        const spot = p.offset(0.5, 1.6, 0.5);
        e.set(spot.x, spot.y, spot.z);
        send(bot, 'position_look', { x: e.x, y: e.y, z: e.z, yaw: 0, pitch: 90, onGround: false, flags: { onGround: false, hasHorizontalCollision: false } });
        await sleep(120);
        bot._client.write('use_item', { hand: 0, sequence: this.seq++, rotation: { x: 0, y: 90 } });
        this.placed++;
    }

    // water that got loose: fill the source, then take the filling out again
    async dry(p) { const w = { pos: p, block: 'stone' }; if (!this.near(p)) await this.flyTo(p.offset(0.5, 2.2, 0.5)); this.put(w); await sleep(250); this.break(p); await sleep(100); }

    break(p) {
        this.bot._client.write('arm_animation', { hand: 0 });
        this.bot._client.write('block_dig', { status: 0, location: { x: p.x, y: p.y, z: p.z }, face: 1, sequence: this.seq++ });
        this.broken++;
    }

    // one step of flight towards a point; hops over what is in between
    step(goal, speed = 0.75) {
        const pos = this.bot.entity.position, d = goal.minus(pos), far = d.norm();
        if (far < 0.05) return true;
        let next = pos.plus(d.scaled(Math.min(1, speed / far)));
        if (!this.fits(next)) {
            next = null;
            for (const up of [0.75, 1.5]) { const p = pos.offset(0, up, 0); if (this.fits(p) && goal.y + 6 > p.y) { next = p; break; } }
            for (let k = 1.5; !next && k <= 8; k += 0.5) { const p = pos.plus(d.scaled(Math.min(1, k / far))); if (this.fits(p)) next = p; }
            if (!next) for (let k = 2; !next && k <= 9; k++) if (this.fits(pos.offset(0, k, 0))) next = pos.offset(0, k, 0);
            if (!next) return false;
        }
        pos.set(next.x, next.y, next.z);
        this.bot.entity.velocity.set(0, 0, 0);
        return far <= speed;
    }

    async flyTo(p, { speed = 0.95, ms = 60000 } = {}) {
        const t = Date.now(), over = Math.max(p.y, this.bot.entity.position.y) + 6, pos = () => this.bot.entity.position;
        const far = Math.hypot(p.x - pos().x, p.z - pos().z) > 12;
        while (far && pos().y < over - 1 && Date.now() - t < ms) { this.step(new Vec3(pos().x, over, pos().z), speed); await sleep(50); }
        while (Math.hypot(p.x - pos().x, p.z - pos().z) > 1 && Date.now() - t < ms) { this.step(new Vec3(p.x, far ? over : p.y, p.z), speed); this.look(new Vec3(p.x, p.y, p.z), 0.2); await sleep(50); }
        while (pos().distanceTo(p) > 1 && Date.now() - t < ms) { if (!this.step(p, speed) && !this.fits(p)) break; await sleep(50); }
        return pos().distanceTo(p) < 4;
    }

    // a place to hover from which `p` is in reach: a little out and above, never inside a wall
    hovers(p, mid) {
        const out = new Vec3(p.x + 0.5 - mid.x, 0, p.z + 0.5 - mid.z), n = out.norm() || 1, o = out.scaled(1 / n), c = p.offset(0.5, 0, 0.5);
        const here = this.bot.entity.position;
        const options = [c.offset(o.x * 2.6, 0.8, o.z * 2.6), c.offset(0, 2.2, 0), c.offset(o.x * 1.6, 2, o.z * 1.6), c.offset(-o.x * 2.4, 1, -o.z * 2.4), c.offset(o.z * 2.5, 1, -o.x * 2.5), c.offset(-o.z * 2.5, 1, o.x * 2.5), c.offset(0, 3.2, 0), c.offset(o.x * 3.4, -1, o.z * 3.4)];
        return [...options.filter(q => this.fits(q) && q.offset(0, 1.62, 0).distanceTo(p.offset(0.5, 0.5, 0.5)) < REACH - 0.2).sort((a, b) => a.distanceTo(here) - b.distanceTo(here)), c.offset(0, 3.4, 0)];
    }

    // `work` = [{ pos, block, facing?, half?, axis?, open?, phase }]. Places everything that is not right yet.
    async build(work, { mid = null, progress = () => {}, halted = () => false, tries = 4 } = {}) {
        if (!work.length) return { done: 0, total: 0, wrong: [] };
        mid = mid || work.reduce((s, w) => s.plus(w.pos), new Vec3(0, 0, 0)).scaled(1 / work.length);
        let left = [];
        for (let n = 0; n < tries && !halted(); n++) {
            const first = work[0].pos;
            if (this.bot.entity.position.distanceTo(first) > 24) await this.flyTo(first.offset(0.5, 5, 0.5));
            for (let t = 0; t < 60 && !this.bot.blockAt(first); t++) await sleep(100); // the land has to load first
            left = work.filter(w => !right(this.bot.blockAt(w.pos), w));
            if (!left.length) break;
            const phases = [...new Set(left.map(w => w.phase ?? 0))].sort((a, b) => a - b);
            let behind = work.length - left.length; // what stood already, and the phases that are through
            for (const phase of phases) {
                const todo = new Set(left.filter(w => (w.phase ?? 0) === phase)), all = todo.size;
                let budget = 0, stuck = 0, aim = null, spots = [], clock = Date.now(), lastDone = Date.now();
                while (todo.size && !halted()) {
                    // by the clock, not by the loop: on a busy machine the loop runs late
                    const passed = Math.min(400, Date.now() - clock);
                    clock = Date.now();
                    budget = Math.min(budget + this.rate * passed / 1000, Math.max(3, this.rate / 3));
                    const from = this.last || this.bot.entity.position;
                    let next = null, low = Infinity;
                    for (const w of todo) { const c = from.distanceTo(w.pos) + w.pos.y * (w.block === 'air' ? -0.6 : 0.4) + (this.hotbar[this.slot] === itemOf(w.block) ? 0 : 0.5) + (this.near(w.pos) ? 0 : 7); if (c < low) { low = c; next = w; } }
                    if (Date.now() - lastDone > this.patience) { for (const w of todo) if (w.pos.distanceTo(next.pos) <= 4) todo.delete(w); aim = null; lastDone = Date.now() - this.patience + Math.min(2000, this.patience / 2); continue; } // no way there: leave it and what is around it, one by one took an hour
                    if (!this.near(next.pos)) {
                        // pick a spot once and fly there; only if it turns out useless try the next one
                        if (aim !== next) { aim = next; spots = this.hovers(next.pos, mid); stuck = 0; }
                        const from0 = this.bot.entity.position.clone(), there = this.step(spots[0], 0.016 * passed);
                        this.look(next.pos);
                        const gone = this.bot.entity.position.distanceTo(from0);
                        if (there || ++stuck > 25 || (gone < 0.05 && stuck > 4)) { spots.shift(); stuck = 0; }
                        if (!spots.length) { todo.delete(next); aim = null; }
                        await sleep(40);
                        continue;
                    }
                    while (budget >= 1 && next) {
                        todo.delete(next);
                        // never wall itself in: move out of the way first
                        const e = this.bot.entity.position;
                        if (Math.abs(e.x - next.pos.x - 0.5) < 0.85 && Math.abs(e.z - next.pos.z - 0.5) < 0.85 && next.pos.y > e.y - 1.05 && next.pos.y < e.y + 1.85) this.step(e.offset(0, 2.2, 0), 2.2);
                        if (next.block === 'water') { await this.pour(next.pos); clock = Date.now(); } else this.put(next);
                        this.last = next.pos;
                        lastDone = Date.now();
                        budget--;
                        if (budget < 1) break;
                        next = null;
                        low = Infinity;
                        for (const w of todo) { const c = this.last.distanceTo(w.pos) + w.pos.y * (w.block === 'air' ? -0.6 : 0.4); if (c < low && this.near(w.pos)) { low = c; next = w; } }
                    }
                    if (this.last) this.look(this.last);
                    if (this.placed % 10 === 0) progress(behind + all - todo.size, work.length);
                    await sleep(40);
                }
                behind += all;
            }
            await sleep(400);
        }
        left = work.filter(w => !right(this.bot.blockAt(w.pos), w));
        return { done: work.length - left.length, total: work.length, wrong: left };
    }
}
