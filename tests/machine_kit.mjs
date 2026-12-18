// Shared by the arcade, elevator and lightshow tests: starts (or, with ATTACH=1, joins) the world "arcadetest" on port 55976, sends console commands,
// places a machine, makes mineflayer players, closes the world. The server pauses when nobody is on it, so a player joins before any waiting.
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const need = createRequire(path.join(ROOT, 'mindcraft', 'package.json'));
export const mineflayer = need('mineflayer'), { Vec3 } = need('vec3');
export const sleep = ms => new Promise(r => setTimeout(r, ms));

export function openWorld(name = 'arcadetest', port = 55976) {
    const run = path.join(ROOT, 'swarm', 'runs', name), logf = path.join(run, 'server.log'), attach = !!process.env.ATTACH;
    const k = { name, port, run, fails: 0, bots: [] };
    const readLog = () => (fs.existsSync(logf) ? fs.readFileSync(logf, 'utf8') : '');
    k.check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); if (!ok) k.fails++; return ok; };
    k.start = async () => {
        if (!attach) { fs.rmSync(path.join(run, 'up'), { force: true }); k.proc = spawn(path.join(ROOT, 'runtime/node/node.exe'), [path.join(ROOT, 'swarm/world.mjs'), name, '--port', String(port)], { cwd: ROOT, stdio: 'ignore', windowsHide: true }); }
        for (let i = 0; i < 240 && !fs.existsSync(path.join(run, 'up')); i++) await sleep(500);
        if (!fs.existsSync(path.join(run, 'up'))) throw new Error('world never came up');
    };
    k.send = async (...lines) => {
        const con = path.join(run, 'console.txt');
        for (let i = 0; i < lines.length; i += 300) {
            while (fs.existsSync(con)) await sleep(100);
            const tmp = path.join(run, 'console.t'); fs.writeFileSync(tmp, lines.slice(i, i + 300).join('\n') + '\n'); fs.renameSync(tmp, con);
        }
        while (fs.existsSync(con)) await sleep(100);
    };
    k.ask = async (cmd, ms = 600) => { const from = readLog().length; await k.send(cmd); await sleep(ms); return readLog().slice(from); };
    // the NBT text after "has the following block data: " of one block
    k.data = async (x, y, z, p) => { const t = await k.ask(`data get block ${x} ${y} ${z} ${p}`), i = t.indexOf('has the following block data: '); return i < 0 ? '' : t.slice(i + 30).split('\n')[0]; };
    k.score = async (name, obj) => { const t = await k.ask(`scoreboard players get ${name} ${obj}`), m = t.match(/has (-?\d+)/); return m ? Number(m[1]) : null; };
    k.sprint = async ticks => { const from = readLog().length; await k.send(`tick sprint ${ticks}`); for (let i = 0; i < 900; i++) { if (readLog().slice(from).includes('Sprint completed')) return; await sleep(200); } throw new Error('sprint timed out'); };
    // count how many of these cells match a block test, e.g. 'minecraft:redstone_lamp[lit=true]'
    k.count = async (cells, test) => { const from = readLog().length; await k.send(...cells.map(c => `execute if block ${c.join(' ')} ${test}`)); await sleep(800); return (readLog().slice(from).match(/Test passed/g) || []).length; };
    // cells in the order they were made; runs of the same plain block along x become one fill
    k.place = async (m, X, Y, Z) => {
        const lines = []; let run = null;
        const flush = () => { if (run) lines.push(run.x0 === run.x1 ? `setblock ${X + run.x0} ${Y + run.y} ${Z + run.z} ${run.state}` : `fill ${X + run.x0} ${Y + run.y} ${Z + run.z} ${X + run.x1} ${Y + run.y} ${Z + run.z} ${run.state}`); run = null; };
        for (const c of m.cells) {
            if (c.data) { flush(); lines.push(`setblock ${X + c.x} ${Y + c.y} ${Z + c.z} ${c.state}${c.data}`); continue; }
            if (run && run.state === c.state && run.y === c.y && run.z === c.z && run.x1 + 1 === c.x) { run.x1 = c.x; continue; }
            flush(); run = { x0: c.x, x1: c.x, y: c.y, z: c.z, state: c.state };
        }
        flush();
        await k.send(...lines); await sleep(1500);
        return lines.length;
    };
    // a one block thick stone shell around the machine's box, with holes where people walk in: holes = [{face:'south', x0,y0,z0,x1,y1,z1}] (box coordinates)
    k.shell = async (m, X, Y, Z, holes = []) => {
        const [w, h, d] = m.size, a = [X - 1, Y - 1, Z - 1], b = [X + w, Y + h, Z + d];
        await k.send(`fill ${a[0]} ${a[1]} ${a[2]} ${b[0]} ${a[1]} ${b[2]} minecraft:stone`, `fill ${a[0]} ${b[1]} ${a[2]} ${b[0]} ${b[1]} ${b[2]} minecraft:stone`,
            `fill ${a[0]} ${a[1]} ${a[2]} ${a[0]} ${b[1]} ${b[2]} minecraft:stone`, `fill ${b[0]} ${a[1]} ${a[2]} ${b[0]} ${b[1]} ${b[2]} minecraft:stone`,
            `fill ${a[0]} ${a[1]} ${a[2]} ${b[0]} ${b[1]} ${a[2]} minecraft:stone`, `fill ${a[0]} ${a[1]} ${b[2]} ${b[0]} ${b[1]} ${b[2]} minecraft:stone`);
        for (const hl of holes) await k.send(`fill ${X + hl[0]} ${Y + hl[1]} ${Z + hl[2]} ${X + hl[3]} ${Y + hl[4]} ${Z + hl[5]} minecraft:air`);
    };
    k.bot = async (username, mode) => {
        const bot = mineflayer.createBot({ host: '127.0.0.1', port, username, version: '1.21.6', auth: 'offline', checkTimeoutInterval: 180000 });
        bot.on('error', e => console.log('bot error', e.message)); bot.on('kicked', r => console.log('kicked', JSON.stringify(r)));
        await new Promise((ok, no) => { bot.once('spawn', ok); bot.once('end', no); });
        k.bots.push(bot);
        if (mode) await k.send(`gamemode ${mode} ${username}`);
        return bot;
    };
    // walk in a straight line to x,z (the floor must be clear), stop when close or after ms
    k.walk = async (bot, x, z, ms = 15000, stop = () => false) => {
        const t0 = Date.now();
        while (Date.now() - t0 < ms) {
            const p = bot.entity.position, dx = x - p.x, dz = z - p.z;
            if (Math.hypot(dx, dz) < 0.35 || stop()) break;
            await bot.look(Math.atan2(-dx, -dz), 0, true); bot.setControlState('forward', true); await sleep(50);
        }
        bot.setControlState('forward', false); await sleep(150);
    };
    k.press = async (bot, c) => {
        const b = bot.blockAt(new Vec3(...c));
        await Promise.race([bot.activateBlock(b), sleep(1500)]).catch(() => {});
    };
    k.close = async () => {
        for (const b of k.bots) try { b.end(); } catch { /* gone */ }
        if (!attach) {
            fs.writeFileSync(path.join(run, 'stop'), '');
            await new Promise(r => { if (!k.proc || k.proc.exitCode !== null) return r(); k.proc.once('exit', r); setTimeout(r, 20000); });
        }
        console.log(k.fails ? `${k.fails} FAILED` : 'ALL PASSED');
        process.exit(k.fails ? 1 : 0);
    };
    return k;
}
