// Subway test in a real world: builds a 3 station line (not straight, different heights), a mineflayer bot walks down the
// stairs, gets into the waiting cart, presses the button, rides to station 2, 3 and back to 1. Times are printed.
// Usage: node tests/machine_subway_test.mjs   (starts and closes its own world m_subway on port 55973)
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { subway, route } from '../mindcraft/src/agent/building/machines/subway.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), RUN = path.join(ROOT, 'swarm/runs/m_subway');
const need = createRequire(path.join(ROOT, 'mindcraft/package.json')), mineflayer = need('mineflayer'), Vec3 = need('vec3');
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0;
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`); if (!ok) fails++; };
const NODE = path.join(ROOT, process.platform === 'win32' ? 'runtime/node/node.exe' : 'node');

const stations = [
    { name: 'Alpha', x: 0, y: 200, z: 0, side: 'south' },
    { name: 'Beta', x: 70, y: 208, z: 25, side: 'north' },
    { name: 'Gamma', x: 150, y: 196, z: -20, side: 'south' },
];
const m = subway({ stations });
check(m.cells.length > 5000 && m.entities.length === 1, `subway returns ${m.cells.length} cells, ${m.entities.length} carts, box ${JSON.stringify(m.box)}`);
check(route(stations).rails.length === 400, 'route() gives the rail cells');

fs.rmSync(RUN + '/up', { force: true });
const proc = spawn(NODE, ['swarm/world.mjs', 'm_subway', '--port', '55973'], { cwd: ROOT, stdio: 'ignore', windowsHide: true });
for (let i = 0; i < 300 && !fs.existsSync(RUN + '/up'); i++) await sleep(500);
check(fs.existsSync(RUN + '/up'), 'world is up');
const logFile = path.join(RUN, 'server.log'), logLen = () => fs.readFileSync(logFile, 'utf8').length;
async function send(lines) {
    for (let i = 0; i < lines.length; i += 1500) {
        const tmp = path.join(RUN, 'tmp_cmds.txt');
        fs.writeFileSync(tmp, lines.slice(i, i + 1500).join('\n') + '\n');
        while (fs.existsSync(path.join(RUN, 'console.txt'))) await sleep(200);
        fs.renameSync(tmp, path.join(RUN, 'console.txt'));
    }
    while (fs.existsSync(path.join(RUN, 'console.txt'))) await sleep(200);
}
async function ask(cmd) { const from = logLen(); await send([cmd]); await sleep(700); return fs.readFileSync(logFile, 'utf8').slice(from); }

let bot;
try {
    const b = m.box;
    await send(['gamerule sendCommandFeedback true', `forceload add ${b.x0 - 8} ${b.z0 - 8} ${b.x1 + 8} ${b.z1 + 8}`]);
    await sleep(8000);
    // compress: runs along x of the same state become one fill, entries with data stay setblocks
    const lines = []; let run = null;
    const flush = () => { if (run) lines.push(run.x0 === run.x1 ? `setblock ${run.x0} ${run.y} ${run.z} ${run.state}` : `fill ${run.x0} ${run.y} ${run.z} ${run.x1} ${run.y} ${run.z} ${run.state}`); run = null; };
    for (const c of m.cells) {
        if (c.data) { flush(); lines.push(`setblock ${c.x} ${c.y} ${c.z} ${c.state}${c.data}`); continue; }
        if (run && run.state === c.state && run.y === c.y && run.z === c.z && run.x1 + 1 === c.x) { run.x1 = c.x; continue; }
        flush(); run = { x0: c.x, x1: c.x, y: c.y, z: c.z, state: c.state };
    }
    flush();
    const t0 = Date.now();
    await send(lines);
    await sleep(3000);
    console.log(`built with ${lines.length} commands in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    await send(['kill @e[type=minecraft:minecart]']);
    for (const e of m.entities) await send([`summon minecraft:minecart ${e.x + 0.5} ${e.y} ${e.z + 0.5}`]);
    await sleep(1500);
    const carts = (await ask('execute as @e[type=minecraft:minecart] run data get entity @s Pos')).match(/entity data/g) || [];
    check(carts.length === 1, `${carts.length} cart stands at the first hold`);

    // ---- walk down the stairs of Alpha
    bot = mineflayer.createBot({ host: '127.0.0.1', port: 55973, username: 'rider', auth: 'offline', version: '1.21.6', checkTimeoutInterval: 180000 });
    bot.on('error', e => console.log('bot error', e.message)); bot.on('kicked', r => console.log('kicked', JSON.stringify(r)));
    await new Promise((ok, no) => { bot.once('spawn', ok); bot.once('end', no); });
    const A = m.stations[0], g = A.entrance[1], dz = stations[0].side === 'south' ? 1 : -1;
    await send(['gamemode survival rider', `tp rider ${A.entrance[0] + 0.5} ${g} ${A.entrance[2] - dz * 2 + 0.5}`]);
    await sleep(3000);
    bot.look(Math.atan2(0, -dz), 0, true);
    bot.setControlState('forward', true);
    const w0 = Date.now(); let stairsOk = false;
    while (Date.now() - w0 < 20000) { await sleep(200); if (bot.entity.position.y <= A.hall[1] + 0.6 && Math.abs(bot.entity.position.z - A.hall[2]) < 7) { stairsOk = true; break; } }
    bot.setControlState('forward', false);
    console.log(`walked to ${bot.entity.position}`);
    check(stairsOk, `walked down the stairs from y ${g} to the platform y ${A.hall[1]} in ${((Date.now() - w0) / 1000).toFixed(1)}s`);

    // ---- ride
    const hold = i => m.holds[i];
    const cartAt = h => Object.values(bot.entities).find(e => e.name === 'minecart' && Math.hypot(e.position.x - (h.x + 0.5), e.position.z - (h.z + 0.5)) < 1.2 && Math.abs(e.position.y - h.y) < 2);
    const log = []; let station = 0;
    let trace = [], samples = [];
    async function atRest(h, ms = 45000) {
        const t = Date.now(); let still = 0, last = null; trace = [];
        while (Date.now() - t < ms) {
            await sleep(250);
            const v = bot.vehicle; if (!v) continue;
            const p = v.position.clone(); trace.push([(Date.now() - t) / 1000, p.x, p.y, p.z]);
            const
 inCell = Math.abs(p.x - (h.x + 0.5)) < 0.9 && Math.abs(p.z - (h.z + 0.5)) < 0.9 && Math.abs(p.y - h.y) < 1.5;
            if (inCell && last && last.distanceTo(p) < 0.02) { if (++still >= 6) return (Date.now() - t) / 1000; } else still = 0;
            last = p;
        }
        return null;
    }
    // the leg order of a full round trip: Alpha f -> Beta f -> Gamma f -> Gamma b -> Beta b -> Alpha b -> Alpha f
    const order = [[0, 'Alpha'], [1, 'Beta'], [2, 'Gamma'], [3, 'Gamma (back)'], [4, 'Beta (back)'], [5, 'Alpha (back)'], [0, 'Alpha again']];
    const cart0 = cartAt(hold(0));
    check(!!cart0, 'bot sees a cart on the hold of Alpha');
    await sleep(500);
    bot.mount(cart0); await sleep(1000);
    check(!!bot.vehicle, 'bot sits in the cart');
    const rideTimes = [];
    for (let leg = 1; leg < order.length; leg++) {
        const from = hold(order[leg - 1][0]), to = hold(order[leg][0]);
        let pressed = false, presses = 0;
        const press = async () => {
            for (const dzp of [2, -2]) {
                const bb = bot.blockAt(new Vec3(from.x, from.y, from.z + dzp));
                if (bb && bb.name.endsWith('button')) {
                    const face = new Vec3(0, 0, dzp > 0 ? 1 : -1);
                    // mineflayer needs the second kind of click to register while riding, so ask again if the button did not go in
                    for (const click of [() => bot.activateBlock(bb), () => bot.activateBlock(bb, face, new Vec3(0.5, 0.5, dzp > 0 ? 0 : 1))]) {
                        await Promise.race([click(), sleep(1500)]).catch(() => {}); await sleep(400);
                        if (bot.blockAt(bb.position).getProperties().powered) break;
                    }
                    presses++; return true;
                }
            }
            return false;
        };
        const tPress = Date.now(); samples = [];
        const sampler = setInterval(() => { if (bot.vehicle) samples.push([(Date.now() - tPress) / 1000, bot.vehicle.position.x, bot.vehicle.position.y, bot.vehicle.position.z]); }, 100);
        pressed = await press();
        if (leg === 4) setTimeout(() => send(['execute as @e[x=121,y=198,z=1,distance=..10] run data get entity @s id']), 4000);
        // a rider whose cart did not leave presses again
        const p0 = bot.vehicle.position.clone();
        for (let k = 0; k < 2 && pressed; k++) { await sleep(5000); if (bot.vehicle.position.distanceTo(p0) > 3) break; console.log('  cart did not leave, pressing again'); await press(); }
        const rest0 = await atRest(to); clearInterval(sampler); const rest00 = rest0; void rest00;
        const rest0b = rest0, rest = rest0 === null ? null : (Date.now() - tPress) / 1000;
        const p = bot.vehicle ? bot.vehicle.position : null;
        rideTimes.push(rest);
        check(rest !== null, `leg ${order[leg - 1][1]} -> ${order[leg][1]}: stopped by itself at the next hold after ${rest ? rest.toFixed(1) : 'never'}s (${presses} press${presses > 1 ? 'es' : ''}) (cart at ${p ? p.toString() : '?'})`);
        if (rest === null) {
            console.log('  trace (s x,y,z b/s):', samples.filter((_, i) => i % 5 === 0).slice(0, 45).map((q, i, a2) => `${q[0].toFixed(1)}s ${q[1].toFixed(0)},${q[2].toFixed(1)},${q[3].toFixed(0)} ${i ? (Math.hypot(q[1] - a2[i - 1][1], q[3] - a2[i - 1][3]) / (q[0] - a2[i - 1][0])).toFixed(1) : ''}`).join(' | '));
            const q = bot.vehicle.position.floored();
            for (let dx = -4; dx <= 4; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) { const b = bot.blockAt(q.offset(dx, dy, dz)); if (b && b.name.includes('rail')) console.log('  near stall', b.position.toString(), b.name, JSON.stringify(b.getProperties())); }
            break;
        }
    }
    // what the server says about the rider at the end
    const out = await ask('data get entity rider Pos');
    console.log((out.match(/\[.*\]/) || [out.slice(-120)])[0]);
    const ride = await ask('data get entity rider RootVehicle');
    check(/minecart/.test(ride), 'server agrees: the rider still sits in a minecart');
    console.log('ride times (s):', rideTimes.map(x => x && x.toFixed(1)).join(', '));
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
