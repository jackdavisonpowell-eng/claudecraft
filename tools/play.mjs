// One click to play: the creative kingdom world, the crew, Claude on the models config/models.json names, and the
// ClaudeCraft game (mods, shaders, Distant Horizons), which joins the world by itself.
//   node tools/play.mjs          start whatever is not running yet
//   node tools/play.mjs stop     save the world and stop what this started (the game you close yourself)
import { spawn, execSync } from 'child_process';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), WORLD = 'creative', PORT = 55951;
const dir = path.join(ROOT, 'swarm', 'runs', WORLD), pidFile = path.join(dir, 'play.json');
const PRISM = path.join(process.env.LOCALAPPDATA, 'Programs', 'PrismLauncher', 'prismlauncher.exe');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pids = fs.existsSync(pidFile) ? JSON.parse(fs.readFileSync(pidFile, 'utf8')) : {};
const alive = pid => { try { return !!pid && (process.kill(pid, 0), true); } catch { return false; } };
const listening = () => new Promise(ok => { const s = net.connect(PORT, '127.0.0.1'); s.once('connect', () => { s.destroy(); ok(true); }); s.once('error', () => ok(false)); });
const save = () => fs.writeFileSync(pidFile, JSON.stringify(pids, null, 1));
const start = (name, args) => {
    const out = fs.openSync(path.join(dir, `local-${name}.log`), 'w'), err = fs.openSync(path.join(dir, `local-${name}.err`), 'w');
    const child = spawn(process.execPath, args, { cwd: ROOT, detached: true, stdio: ['ignore', out, err], windowsHide: true });
    child.unref();
    pids[name] = child.pid; save();
    console.log(`${name} started`);
};

if (process.argv[2] === 'stop') {
    for (const name of ['claude', 'crew']) if (alive(pids[name])) { try { execSync(`taskkill /PID ${pids[name]} /T /F`, { stdio: 'ignore' }); } catch { /* already gone */ } console.log(`${name} stopped`); }
    if (alive(pids.world)) {
        fs.writeFileSync(path.join(dir, 'stop'), ''); // the world saves itself, then closes
        for (let i = 0; i < 60 && alive(pids.world); i++) await sleep(1000);
        console.log(alive(pids.world) ? 'the world is still saving' : 'world saved and closed');
    }
    process.exit(0);
}

const crew = Math.max(1, Math.min(30, parseInt(fs.readFileSync(path.join(dir, 'crew-size'), 'utf8')) || 30));
if (!(await listening())) {
    try { fs.rmSync(path.join(dir, 'up')); } catch { /* none */ } // left behind when a world was killed
    start('world', ['swarm/world.mjs', WORLD, '--port', String(PORT), '--horizons']);
} else console.log('world already open');
// the game takes longer to load than the world, so both start together
if (!process.argv.includes('--nogame')) { spawn(PRISM, ['--launch', 'ClaudeCraft'], { detached: true, stdio: 'ignore' }).unref(); console.log('game starting'); }
for (let i = 0; i < 180 && !fs.existsSync(path.join(dir, 'up')); i++) await sleep(1000);
if (!fs.existsSync(path.join(dir, 'up'))) { console.log('the world did not open: see swarm/runs/creative/local-world.err'); await sleep(15000); process.exit(1); }
if (!alive(pids.crew)) start('crew', ['tools/crew.mjs', WORLD, String(PORT), String(crew - 1)]); else console.log('crew already there');
await sleep(8000); // the crew logs in before Claude starts handing out work
if (!alive(pids.claude)) start('claude', ['tools/claude.mjs', WORLD, '--port', String(PORT), '--crew', Array.from({ length: crew }, (_, i) => (i ? `scout${i}` : 'scout')).join(',')]);
else console.log('Claude already there');
console.log('ready');
await sleep(3000);
