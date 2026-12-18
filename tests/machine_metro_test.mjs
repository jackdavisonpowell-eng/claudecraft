// Metro test in a real world: a mineflayer rider gets into the cart, presses the button, rides A to B, gets out, gets in again, rides back, twice,
// on a straight 80 line and on a 200 line with two bends and a climb of 8 up and down. Then the call button with the cart at the far end.
// Prints seconds per ride and where it stopped (the line stays forceloaded for the rides, see the note below; the call test drops it).
// Usage: node tests/machine_metro_test.mjs   (starts and closes its own world metrotest on port 55975)
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { metro } from '../mindcraft/src/agent/building/machines/metro.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), RUN = path.join(ROOT, 'swarm/runs/metrotest'), PORT = 55975;
const need = createRequire(path.join(ROOT, 'mindcraft/package.json')), mineflayer = need('mineflayer'), Vec3 = need('vec3');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) fails++; };
const NODE = path.join(ROOT, process.platform === 'win32' ? 'runtime/node/node.exe' : 'node');
const DIRV = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };

const lines = {
    straight: { origin: [0, 200, 0], path: [[0, 0, 0], [80, 0, 0]] },
    bends: { origin: [0, 200, 300], path: [[0, 0, 0], [90, 0, 0], [90, 8, 55], [145, 0, 55]] },
};
const abs = (o, p) => [o[0] + p[0], o[1] + p[1], o[2] + p[2]];

// ---- the plain checks, no world
const bad = [[[[0, 0, 0], [80, 3, 3]]], [[[0, 0, 0], [80, 0, 0], [80, 0, 5], [0, 0, 5]]], [[[0, 0, 0], [10, 0, 0]]]];
for (const [p] of bad) { let err = ''; try { metro({ path: p }); } catch (e) { err = e.message; } check(!!err, `bad path is refused: ${err}`); }
const long = metro({ path: [[10, 70, 10], [10, 70, 410]] });
check(long.box.x0 < 0 && long.box.y0 < 0 && long.rails === 401 && long.cells.length > 5000, `400 line: ${long.cells.length} cells, box ${JSON.stringify(long.box)}, ${long.stations[0].commands} command blocks per tower`);

fs.rmSync(RUN + '/up', { force: true });
const proc = spawn(NODE, ['swarm/world.mjs', 'metrotest', '--port', String(PORT)], { cwd: ROOT, stdio: 'ignore', windowsHide: true });
for (let i = 0; i < 300 && !fs.existsSync(RUN + '/up'); i++) await sleep(500);
check(fs.existsSync(RUN + '/up'), 'world is up');
const logFile = path.join(RUN, 'server.log'), logLen = () => fs.readFileSync(logFile, 'utf8').length;
async function send(cmds) {
    for (let i = 0; i < cmds.length; i += 1500) {
        const tmp = path.join(RUN, 'console.t');
        fs.writeFileSync(tmp, cmds.slice(i, i + 1500).join('\n') + '\n');
        while (fs.existsSync(path.join(RUN, 'console.txt'))) await sleep(200);
        fs.renameSync(tmp, path.join(RUN, 'console.txt'));
    }
    while (fs.existsSync(path.join(RUN, 'console.txt'))) await sleep(200);
}
async function ask(cmd) { const from = logLen(); await send([cmd]); await sleep(700); return fs.readFileSync(logFile, 'utf8').slice(from); }
// runs of the same block along x or z, then along y, become fills; blocks with data stay setblocks
function compress(cells, o) {
    const cmds = [], plain = new Map();
    for (const c of cells) {
        const x = c.x + o[0], y = c.y + o[1], z = c.z + o[2];
        if (c.data) cmds.push(`setblock ${x} ${y} ${z} ${c.state}${c.data}`); else plain.set(`${x},${y},${z}`, c.state);
    }
    const done = new Set(), key = (x, y, z) => `${x},${y},${z}`;
    for (const [k, st] of plain) {
        if (done.has(k)) continue;
        let [x0, y0, z0] = k.split(',').map(Number), x1 = x0, y1 = y0, z1 = z0;
        const ok = (xa, xb, ya, yb, za, zb) => { for (let x = xa; x <= xb; x++) for (let y = ya; y <= yb; y++) for (let z = za; z <= zb; z++) if (plain.get(key(x, y, z)) !== st || done.has(key(x, y, z))) return false; return true; };
        while (ok(x1 + 1, x1 + 1, y0, y1, z0, z1)) x1++;
        while (ok(x0, x1, y0, y1, z1 + 1, z1 + 1)) z1++;
        while (ok(x0, x1, y1 + 1, y1 + 1, z0, z1)) y1++;
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) done.add(key(x, y, z));
        cmds.push(x0 === x1 && y0 === y1 && z0 === z1 ? `setblock ${x0} ${y0} ${z0} ${st}` : `fill ${x0} ${y0} ${z0} ${x1} ${y1} ${z1} ${st}`);
    }
    return cmds;
}

let bot;
async function build(name, def) {
    const m = metro({ path: def.path }), o = def.origin, b = m.box;
    await send([`forceload add ${o[0] + b.x0 - 8} ${o[2] + b.z0 - 8} ${o[0] + b.x1 + 8} ${o[2] + b.z1 + 8}`]);
    await sleep(9000);
    const cmds = compress(m.cells, o), t0 = Date.now();
    await send(cmds);
    await sleep(3000);
    const h = m.stations.map(s => abs(o, s.hold));
    for (const p of h) await send([`kill @e[type=minecraft:minecart,x=${p[0]},y=${p[1]},z=${p[2]},distance=..3]`]);
    const e = m.entities[0];
    await send([`summon minecraft:minecart ${o[0] + e.x + 0.5} ${o[1] + e.y} ${o[2] + e.z + 0.5}`]);
    await sleep(1000);
    console.log(`${name}: ${m.rails} rails, ${m.cells.length} cells in ${cmds.length} commands, built in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    return m;
}
const cartNear = h => Object.values(bot.entities).find(e => e.name === 'minecart' && Math.hypot(e.position.x - (h[0] + 0.5), e.position.z - (h[2] + 0.5)) < 1.5 && Math.abs(e.position.y - h[1]) < 2);
async function press(btn, dirName) {
    const bb = bot.blockAt(new Vec3(...btn));
    if (!bb || !bb.name.endsWith('button')) return false;
    const d = DIRV[dirName], face = new Vec3(d[0], 0, d[1]);
    // mineflayer needs the second kind of click to register while riding, so ask again if the button did not go in
    for (const click of [() => bot.activateBlock(bb), () => bot.activateBlock(bb, face, new Vec3(0.5, 0.5, 0.5))]) {
        await Promise.race([click(), sleep(1500)]).catch(() => {}); await sleep(400);
        if (bot.blockAt(bb.position).getProperties().powered) return true;
    }
    return false;
}
// press the button of station `s` and wait until the cart you sit in has stopped by itself; returns { secs, at } or null
async function ride(m, o, from, to, ms = 90000) {
    const S = m.stations, btn = abs(o, S[from].button), dest = abs(o, S[to].hold), ln = S[from].facing;
    const t0 = Date.now(); let pressed = await press(btn, ln), trace = [];
    const p0 = bot.vehicle.position.clone();
    let still = 0, last = null, lastMove = t0;
    while (Date.now() - t0 < ms) {
        await sleep(250);
        if (!bot.vehicle) continue;
        const p = bot.vehicle.position.clone(); trace.push([(Date.now() - t0) / 1000, p]);
        if (!pressed && Date.now() - t0 > 3000) pressed = await press(btn, ln);
        if (p.distanceTo(p0) < 1 && Date.now() - t0 > 6000 && Date.now() - t0 < 6300) { console.log('  cart did not leave, pressing again'); await press(btn, ln); }
        // the client's idea of where a cart rests can be a block off, so the server says where it really stopped
        if (last && last.distanceTo(p) >= 0.02) lastMove = Date.now();
        if (last && last.distanceTo(p) < 0.02 && p.distanceTo(p0) > 5) {
            if (++still >= 6) {
                const out = await ask(`execute positioned ${dest[0]} ${dest[1]} ${dest[2]} run data get entity @e[type=minecraft:minecart,distance=..3,limit=1] Pos`);
                const q = (out.match(/\[([-\d.]+)d, ([-\d.]+)d, ([-\d.]+)d\]/) || []).slice(1).map(Number);
                if (q.length === 3) return { secs: (lastMove - t0) / 1000, at: new Vec3(q[0] - dest[0] - 0.5, q[1] - dest[1], q[2] - dest[2] - 0.5) };
                console.log('  stopped, but not on the hold of the end station, at ' + p); return null;
            }
        } else still = 0;
        last = p;
    }
    console.log('  trace:', trace.filter((_, i) => i % 12 === 0).slice(-14).map(([t, p]) => `${t.toFixed(0)}s ${p.x.toFixed(0)},${p.y.toFixed(1)},${p.z.toFixed(0)}`).join(' | '));
    return null;
}
async function getIn(h) {
    bot.vehicle = null;
    for (let i = 0; i < 40 && !cartNear(h); i++) await sleep(250);
    const c = cartNear(h);
    if (!c) return false;
    for (let k = 0; k < 4; k++) {
        bot.mount(c); await sleep(1200);
        if (await riding()) { bot.vehicle = bot.vehicle || c; follow(); return true; }
    }
    return false;
}
// mineflayer does not move its own position with the cart, and the server takes the chunks around a rider from what the client reports
let follower = null;
const follow = () => { bot.physicsEnabled = false; clearInterval(follower); follower = setInterval(() => { const v = bot.vehicle; if (v) { bot.entity.position.set(v.position.x, v.position.y + 0.3, v.position.z); bot.entity.velocity.set(0, 0, 0); } }, 20); };
const riding = async () => /following entity data/.test(await ask('data get entity rider RootVehicle'));
// mineflayer's own dismount does nothing on 1.21.6, and a bot that stepped out and in again keeps a stale position the server takes its chunks from
// (the cart then stops at the edge of the area around where it got out). So a rider that gets out leaves the game and comes back as a fresh connection on the platform.
async function connect() {
    bot = mineflayer.createBot({ host: '127.0.0.1', port: PORT, username: 'rider', auth: 'offline', version: '1.21.6', checkTimeoutInterval: 180000 });
    bot.on('error', e => console.log('bot error', e.message)); bot.on('kicked', r => console.log('kicked', JSON.stringify(r)));
    await new Promise((ok, no) => { bot.once('spawn', ok); bot.once('end', no); });
}
async function getOut(at) {
    clearInterval(follower); bot.end(); await sleep(2500);
    await connect(); await send(['gamemode survival rider', `tp rider ${at[0] + 0.5} ${at[1]} ${at[2] + 0.5}`]); await sleep(4000);
    return !(await riding());
}
const fmt = a => `(${a.x.toFixed(2)}, ${a.y.toFixed(2)}, ${a.z.toFixed(2)})`;

try {
    await send(['gamerule sendCommandFeedback true', 'gamerule commandBlockOutput false']);
    const built = {};
    for (const [name, def] of Object.entries(lines)) built[name] = await build(name, def);
    // NOTE: the line stays forceloaded during the rides. A mineflayer rider does not move the chunks around itself with the cart (the cart then freezes at the edge of
    // the area around where the ride began), so a ride can not be tested with only the rider's surroundings loaded. The call test below does drop the forceload.

    bot = mineflayer.createBot({ host: '127.0.0.1', port: PORT, username: 'rider', auth: 'offline', version: '1.21.6', checkTimeoutInterval: 180000 });
    bot.on('error', e => console.log('bot error', e.message)); bot.on('kicked', r => console.log('kicked', JSON.stringify(r)));
    await new Promise((ok, no) => { bot.once('spawn', ok); bot.once('end', no); });

    for (const [name, def] of Object.entries(lines)) {
        const m = built[name], o = def.origin, S = m.stations, hold = S.map(s => abs(o, s.hold));
        const stand = i => abs(o, S[i].stand);
        await send(['gamemode survival rider', `tp rider ${stand(0)[0] + 0.5} ${stand(0)[1]} ${stand(0)[2] + 0.5}`]);
        await sleep(6000);
        check(!!cartNear(hold[0]), `${name}: a cart waits on the hold of A`);
        const times = [];
        let at = 0;
        for (let trip = 1; trip <= 4; trip++) { // A->B, B->A, A->B, B->A
            const from = at, to = 1 - at;
            if (!(await getIn(hold[from]))) { check(false, `${name}: leg ${trip} bot gets into the cart at ${S[from].name}`); break; }
            const r = await ride(m, o, from, to);
            check(!!r, `${name}: ride ${trip} ${S[from].name} -> ${S[to].name} ${r ? `${r.secs.toFixed(1)}s, stopped on the hold at offset ${fmt(r.at)}` : 'never stopped at the end'}`);
            if (!r) break;
            times.push(r.secs.toFixed(1));
            const out = await getOut(stand(to));
            check(out, `${name}: bot got out at ${S[to].name}`);
            at = to;
        }
        console.log(`${name} seconds per ride: ${times.join(', ')}`);
        if (bot.vehicle) await getOut(stand(at));

        if (name === 'bends') {
            // call: the cart sits at B, the rider stands at A, nothing near B is loaded
            if (at === 0) { await getIn(hold[0]); const r = await ride(m, o, 0, 1); check(!!r, `call setup: cart rides to B in ${r && r.secs.toFixed(1)}s`); await getOut(stand(1)); at = 1; }
            await send(['forceload remove all']);
            await send([`tp rider ${stand(0)[0] + 0.5} ${stand(0)[1]} ${stand(0)[2] + 0.5}`]);
            await sleep(9000);
            const far = await ask(`execute if loaded ${hold[1][0]} ${hold[1][1]} ${hold[1][2]}`);
            const ticking = await ask(`execute positioned ${hold[1][0]} ${hold[1][1]} ${hold[1][2]} if entity @e[type=minecraft:minecart,distance=..3]`);
            console.log(`call: rider at A, far end loaded: ${/passed/i.test(far)}, cart still found there by the server: ${/passed/i.test(ticking)}, cart seen by rider: ${!!cartNear(hold[0])}`);
            check(!cartNear(hold[0]), 'call: no cart at A');
            const t0 = Date.now(); await press(abs(o, S[0].button), S[0].facing);
            let arrived = null;
            const A0 = hold[0], atA = () => ask(`execute positioned ${A0[0]} ${A0[1]} ${A0[2]} run data get entity @e[type=minecraft:minecart,distance=..3,limit=1] Pos`);
            while (Date.now() - t0 < 120000) {
                const q = ((await atA()).match(/\[([-\d.]+)d, ([-\d.]+)d, ([-\d.]+)d\]/) || []).slice(1).map(Number);
                if (q.length === 3) { await sleep(1500); const q2 = ((await atA()).match(/\[([-\d.]+)d/) || [])[1]; if (Math.abs(q2 - q[0]) < 0.01) { arrived = (Date.now() - t0) / 1000 - 2.9; break; } }
            }
            check(arrived !== null, `call: the cart came from B to A in ${arrived && arrived.toFixed(1)}s`);
            const fl = await ask(`forceload query ${hold[1][0]} ${hold[1][2]}`);
            console.log(`  forceload of the far end right after arrival: ${/is marked/i.test(fl) ? 'still on' : 'off'} (released after ${(m.forceloadTicks / 20).toFixed(0)}s)`);
            if (arrived !== null) {
                const ok = (await getIn(hold[0])) && await ride(m, o, 0, 1);
                check(!!ok, `call: ride from A to B with the called cart ${ok ? ok.secs.toFixed(1) + 's' : ''}`);
                await getOut(stand(1));
            }
            await sleep(Math.max(0, m.forceloadTicks / 20 * 1000 + 3000 - (Date.now() - t0)));
            const fl2 = await ask(`forceload query ${hold[1][0]} ${hold[1][2]}`);
            check(!/is marked/i.test(fl2), `call: forceload dropped again after the delay (${(fl2.match(/Chunk at[^\n]*/) || [fl2.slice(-100)])[0]})`);
        }
    }
} catch (e) {
    console.log('ERROR', e.stack || e); fails++;
} finally {
    try { bot && bot.end(); } catch { /* gone */ }
    fs.writeFileSync(path.join(RUN, 'stop'), '');
    await sleep(8000);
    if (proc.exitCode === null) await new Promise(r => { proc.once('exit', r); setTimeout(r, 15000); });
    console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
    process.exit(fails ? 1 : 0);
}
