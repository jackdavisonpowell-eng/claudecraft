// Going somewhere together: on foot behind somebody, or on horses. Everybody sees the leader for himself, remembers the
// way they took and goes the same way in a column, so nobody walks through a wall and nobody has to look for a path.
// tools/claude.mjs writes who comes along into bots/.company-<port>.json and puts them on their horses.
import fs from 'fs';
import Vec3 from 'vec3';

export const noteAt = port => `bots/.company-${port}.json`; // one for every world
const around = a => Math.atan2(Math.sin(a), Math.cos(a));
export const GAPS = { walk: { back: 1.9, side: 1.3, r: 0.3, tall: 1.8 }, horse: { back: 3.4, side: 2.2, r: 0.7, tall: 2.6 }, happy_ghast: { back: 8, side: 6.5, r: 2, tall: 4 } };
// place 0 rides beside the leader, the others three abreast behind them
export const placeOf = (slot, gap) => (slot === 0 ? { back: 0.4, side: gap.side * 1.2 } : { back: gap.back * (1 + Math.floor((slot - 1) / 3)), side: gap.side * [0, -1, 1][(slot - 1) % 3] });

export function comeAlong(bot, port, { free = () => true } = {}) {
    let note = null, seen = 0, trail = [], s = null, on = false, last = null, mount = null, narrow = 0, spot = null; // where the horse is, kept here: the library adds up our own steps twice
    const seats = new Map(); // what carries whom; mineflayer forgets to tell when somebody gets off
    bot._client.on('set_passengers', p => { if (p.passengers.length) seats.set(p.entityId, p.passengers); else seats.delete(p.entityId); });
    bot._client.on('entity_destroy', p => { for (const id of p.entityIds) seats.delete(id); });
    const under = id => { for (const [v, who] of seats) if (who.includes(id)) return bot.entities[v] || null; return null; };
    bot._client.on('vehicle_move', p => { const now = new Vec3(p.x, p.y, p.z); if (spot && now.distanceTo(spot) > 5) { trail = []; s = null; } spot = now; narrow = Date.now() + 1500; }); // the server says no: the horse is there
    for (const e of ['sync_entity_position', 'entity_teleport']) bot._client.on(e, p => { if (p.entityId !== mount || !spot) return; const now = new Vec3(p.x, p.y, p.z); if (now.distanceTo(spot) > 8) { spot = now; trail = []; s = null; narrow = Date.now() + 1500; } }); // somebody brought the horse over
    const offHorse = async () => { for (const shift of [true, false]) { bot._client.write('player_input', { inputs: { shift } }); await new Promise(r => setTimeout(r, 120)); } };
    const solid = (x, y, z, r, tall) => { // does a body standing there touch anything?
        for (let a = Math.floor(x - r); a <= Math.floor(x + r); a++) for (let c = Math.floor(z - r); c <= Math.floor(z + r); c++) for (let b = Math.floor(y - 0.5); b <= Math.floor(y + tall); b++) {
            const q = bot.blockAt(new Vec3(a, b, c), false);
            for (const [x0, y0, z0, x1, y1, z1] of q?.shapes || []) if (a + x0 < x + r - 1e-4 && a + x1 > x - r + 1e-4 && c + z0 < z + r - 1e-4 && c + z1 > z - r + 1e-4 && b + y0 < y + tall && b + y1 > y + 1e-4) return true;
        }
        return false;
    };
    const stand = (p, gap, air) => { // the height to stand at beside the trail, or null
        for (const d of [0, 0.5, 1, -0.5, -1, -1.5, -2]) { const y = Math.round((p.y + d) * 16) / 16; if (!solid(p.x, y, p.z, gap.r, gap.tall) && (air || solid(p.x, y - 0.15, p.z, gap.r, 0.1))) return new Vec3(p.x, y, p.z); }
        return null;
    };
    const along = t => { // the trail at so many blocks from its beginning
        let i = trail.length - 1;
        while (i > 0 && trail[i].s > t) i--;
        const a = trail[i], b = trail[i + 1] || a, f = b === a ? 0 : Math.max(0, Math.min(1, (t - a.s) / (b.s - a.s)));
        return { p: a.p.plus(b.p.minus(a.p).scaled(f)), dir: b === a ? (i ? a.p.minus(trail[i - 1].p) : new Vec3(0, 0, 1)) : b.p.minus(a.p), air: a.air };
    };
    const let_go = () => { if (!on) return; on = false; trail = []; s = null; bot.physicsEnabled = last.physics; bot._client.write('abilities', { flags: 0 }); };
    const timer = setInterval(() => {
        if (bot.ended || !bot.entity) return;
        if (Date.now() - seen > 500) { seen = Date.now(); try { note = JSON.parse(fs.readFileSync(noteAt(port), 'utf8')); } catch { note = null; } }
        const slot = note && Date.now() - note.beat < 8000 ? note.crew.indexOf(bot.username) : -1, mine = under(bot.entity.id);
        if (slot < 0 || !free()) { if (on && mine) offHorse(); return let_go(); }
        if (note.sit) return; // a chair holds him
        const lead = bot.players[note.who]?.entity;
        if (!lead) { trail = []; s = null; return; }
        if (!on) { on = true; last = { physics: bot.physicsEnabled }; bot.physicsEnabled = false; bot._client.write('abilities', { flags: 2 }); }
        const carrier = under(lead.id), at = (carrier || lead).position.clone(), gap = { ...(GAPS[mine ? note.mount : 'walk'] || GAPS.horse) }, fresh = mine && mine.id !== mount;
        if (fresh) spot = mine.position.clone();
        mount = mine ? mine.id : null;
        const me = mine ? spot : bot.entity.position;
        if (!trail.length || at.distanceTo(trail.at(-1).p) > 14) { trail = [{ p: me.clone(), s: 0, air: true }, { p: at, s: me.distanceTo(at), air: false }]; s = 0; }
        else { const step = at.distanceTo(trail.at(-1).p); if (step > 0.25) trail.push({ p: at, s: trail.at(-1).s + step, air: !solid(at.x, at.y - 0.6, at.z, 0.3, 0.5) }); }
        while (trail.length > 2 && trail[1].s < (s ?? 0) - 4) trail.shift();
        const place = placeOf(slot, gap), end = trail.at(-1).s - place.back;
        if (Date.now() < narrow && me.distanceTo(along(s).p) > 2) { // held up: go on from the nearest piece of the trail nothing stands in front of
            const open = q => { const d = q.minus(me), k = Math.ceil(d.norm() / 0.6); for (let i = 1; i <= k; i++) { const c = me.plus(d.scaled(i / k)); if (solid(c.x, c.y, c.z, gap.r, gap.tall) && solid(c.x, c.y + 1, c.z, gap.r, gap.tall)) return false; } return true; };
            for (const q of [...trail].sort((a, b) => a.p.distanceTo(me) - b.p.distanceTo(me)).slice(0, 40)) if (open(q.p)) { s = Math.min(q.s, end); break; }
        }
        const go = Math.max(0, end - s), v = Math.min(mine ? 1.6 : 1.1, go * 0.22);
        s += v < 0.01 ? 0 : v;
        const { p, dir, air } = along(s), l = Math.hypot(dir.x, dir.z) || 1, flat = new Vec3(-dir.z / l, 0, dir.x / l);
        let goal = null;
        const tight = w => [2, 4].some(k => { const q = along(Math.min(trail.at(-1).s, s + k)), m = Math.hypot(q.dir.x, q.dir.z) || 1; return !stand(q.p.plus(new Vec3(-q.dir.z / m, 0, q.dir.x / m).scaled(place.side * w)), gap, q.air); }); // a gate is coming: fall in line before it
        for (const w of Date.now() < narrow ? [0] : [1, 0.6, 0.3, 0]) { if (w && slot && tight(w)) continue; goal = stand(p.plus(flat.scaled(place.side * w)), gap, air); if (goal) break; }
        goal ||= p;
        const way = goal.minus(me), far = way.norm(), next = far < 0.03 ? me : me.plus(way.scaled(Math.min(1, (v + 0.35) / far)));
        if (!Number.isFinite(next.x)) return;
        const moving = Math.hypot(way.x, way.z) > 0.12, face = moving ? way : at.minus(me), yaw = Math.atan2(-face.x, -face.z), turn = bot.entity.yaw + Math.max(-0.35, Math.min(0.35, around(yaw - bot.entity.yaw)));
        bot.look(turn, 0, true).catch(() => {});
        if (mine) {
            if (far >= 0.03) { spot = next.clone(); bot._client.write('vehicle_move', { x: next.x, y: next.y, z: next.z, yaw: 180 - turn * 180 / Math.PI, pitch: 0, onGround: !air }); }
            bot.entity.position.set(next.x, next.y + 0.8, next.z);
        } else { me.set(next.x, next.y, next.z); bot.entity.velocity.set(0, 0, 0); }
    }, 50);
    bot.on('end', () => clearInterval(timer));
    return { riding: () => under(bot.entity?.id), off: offHorse };
}
