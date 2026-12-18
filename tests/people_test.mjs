// Are the people of a town where their day says they should be? Watches them with a bot of its own and compares with people.json.
// Usage: node tests/people_test.mjs <world> <town name> --port N [--at 3000,7000,12500,18000] [--settle 100] [--watch seconds]
//   --at      sets these times of day one after the other, waits --settle seconds (they walk there) and counts
//   --watch   only looks on, every 10 seconds, and reports who stood still where he should not
import fs from 'fs'; import { createRequire } from 'module';
const need = createRequire(new URL('../mindcraft/package.json', import.meta.url)), mineflayer = need('mineflayer'), Vec3 = need('vec3'), arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d), [world, town] = process.argv.slice(2), sleep = ms => new Promise(r => setTimeout(r, ms));
const { people } = JSON.parse(fs.readFileSync(`swarm/runs/${world}/people/${town}/people.json`)), con = c => { for (let t = 0; ; t++) try { fs.appendFileSync(`swarm/runs/${world}/console.txt`, c + '\n'); return; } catch (e) { if (t > 60) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } };
const bot = mineflayer.createBot({ host: '127.0.0.1', port: +arg('--port', 55974), username: 'inspector3', auth: 'offline', version: '1.21.6', viewDistance: 12, checkTimeoutInterval: 180000 });
bot.physicsEnabled = false;
await new Promise(r => bot.once('spawn', r));
const all = people.flatMap(p => p.day.flatMap(d => d.go.map(g => g.at))), mid = [0, 2].map(i => Math.round((Math.min(...all.map(a => a[i])) + Math.max(...all.map(a => a[i]))) / 2));
con('gamemode spectator inspector3'); con(`tp inspector3 ${mid[0]} 130 ${mid[1]}`);
await sleep(6000);
const text = v => (v == null ? '' : typeof v === 'string' ? v : v.type === 'compound' || v.type ? text(v.value) : v.text !== undefined ? text(v.text) : ''), nameOf = e => text(e.metadata?.[2]);
const look = () => { const m = new Map(), twice = []; for (const e of Object.values(bot.entities)) if (e.name === 'villager' && e.position.y > -64 && e.metadata?.[9] !== 0) { const n = nameOf(e); if (m.has(n)) twice.push(n); m.set(n, { p: e.position.clone(), pose: e.metadata?.[6], id: e.id }); } return { m, twice }; };
const walls = p => [0.3, 1.5].some(h => { const b = bot.blockAt(new Vec3(p.x, p.y + h, p.z).floored()); return b && !/door|bed|stairs|slab|carpet|gate|ladder/.test(b.name) && (b.shapes || []).some(s => { const x = p.x - b.position.x, y = p.y + h - b.position.y, z = p.z - b.position.z; return x > s[0] && x < s[3] && y > s[1] && y < s[4] && z > s[2] && z < s[5]; }); });
const still = new Map(); // who stood at a wrong place the last time: somebody at the same spot twice is stuck
const report = async label => {
    const a = look(), t = bot.time.timeOfDay; await sleep(3000); const b = look(), c = { there: 0, walking: 0, off: 0, stuck: 0, missing: 0, inWall: 0, asleep: 0, flat: 0, outside: 0 }, odd = [], does = {}, cells = new Map();
    for (const p of people) {
        const e = b.m.get(p.words.name), was = a.m.get(p.words.name);
        if (!e) { c.missing++; odd.push(`${p.words.name} missing`); continue; }
        const d = p.day.find(q => t >= q.from && t <= q.to), at = d.go.find(g => Math.hypot(g.at[0] - e.p.x, g.at[2] - e.p.z) < 1.2 && Math.abs(g.at[1] - e.p.y) < 1.3), moved = was ? was.p.distanceTo(e.p) : 9;
        if (moved > 0.8) c.walking++; else if (at) { c.there++; does[d.does] = (does[d.does] || 0) + 1; if (!at.house) c.outside++; } else { const k = e.p.toString(), before = still.get(p.id) === k; still.set(p.id, k); c[before ? 'stuck' : 'off']++; odd.push(`${p.id} ${p.words.name} ${before ? 'STUCK' : 'about to leave'} at ${k} instead of ${d.does}`); }
        if (walls(e.p)) { c.inWall++; odd.push(`${p.words.name} in a wall at ${e.p.toString()}`); }
        if (e.pose === 2) { if (at?.what === 'bed') c.asleep++; else { c.flat++; odd.push(`${p.words.name} lies down at ${e.p.toString()}`); } }
        const k = e.p.floored().toString(); cells.set(k, (cells.get(k) || 0) + 1);
    }
    console.log(`${label} (day tick ${t}): ${c.there} of ${people.length} at their place (${Object.entries(does).map(([k, v]) => `${v} ${k}`).join(', ')}; ${c.outside} of them outdoors), ${c.walking} walking, ${c.off} about to leave, ${c.stuck} stuck, ${c.missing} missing, ${c.inWall} in a wall, ${c.asleep} lying in bed, ${c.flat} lying elsewhere, most in one spot ${Math.max(0, ...cells.values())}, twice there ${b.twice.length}`);
    if (odd.length) console.log('   ' + odd.slice(0, 8).join('\n   '));
    return { c, pos: b.m };
};
if (process.argv.includes('--watch')) {
    const end = Date.now() + 1000 * arg('--watch', 120), trail = new Map(); let doors = new Set();
    while (Date.now() < end) { const { pos } = await report('now'); for (const [n, e] of pos) { if (!trail.has(n)) trail.set(n, new Set()); trail.get(n).add(e.p.floored().toString()); } await sleep(7000); }
    const n = [...trail.values()].map(s => s.size).sort((a, b) => a - b); console.log(`different squares per person seen: least ${n[0]}, middle ${n[n.length >> 1]}, most ${n.at(-1)}`);
} else for (const t of arg('--at', '3000,6800,12300,18000').split(',')) { con(`time set ${t}`); await sleep(1000 * arg('--settle', 100)); await report({ 3000: 'morning', 6800: 'noon', 12300: 'evening', 18000: 'night' }[t] || t); }
bot.quit(); setTimeout(() => process.exit(0), 500);
