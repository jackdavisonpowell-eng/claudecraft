// Keep one Minecraft world open, separate from whatever builds in it, so builders can be stopped and changed freely.
// Usage: node swarm/world.mjs <name> [--port 55951] [--seed N]
// In swarm/runs/<name>: write server commands to console.txt (one per line), create "stop" to save and close.
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const LIVE = process.argv.includes('--survival'); // a real survival world: monsters, nights, weather
const name = process.argv[2], dir = path.join(ROOT, 'swarm', 'runs', name);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n'); // accepted by the owner for this project
const ops = path.join(ROOT, 'config', 'ops.json');
if (fs.existsSync(ops)) fs.copyFileSync(ops, path.join(dir, 'ops.json'));
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${arg('--port', 55951)}`, 'online-mode=false', 'enforce-secure-profile=false', `level-seed=${arg('--seed', '')}`,
    ...(LIVE ? ['difficulty=normal', 'gamemode=survival'] : ['difficulty=peaceful', 'gamemode=creative', 'enable-command-block=true']), 'allow-flight=true', 'spawn-protection=0', 'view-distance=10', 'simulation-distance=4', 'max-players=40', 'max-tick-time=-1', `motd=${name}`].join('\n') + '\n');
fs.cpSync(path.join(ROOT, 'swarm/packs/claude_magic'), path.join(dir, 'world/datapacks/claude_magic'), { recursive: true }); // enchantments only load when a world opens
// --horizons: the same world on Fabric with Distant Horizons, which sends far land to players who have that mod. Others notice nothing.
const kit = path.join(ROOT, 'swarm/runs/_fabric'), FAR = process.argv.includes('--horizons');
if (FAR) {
    fs.cpSync(path.join(kit, 'mods'), path.join(dir, 'mods'), { recursive: true });
    const far = path.join(dir, 'config/DistantHorizons.toml'); // the builders and the player's game need the processor more than the far land does
    if (fs.existsSync(far)) fs.writeFileSync(far, fs.readFileSync(far, 'utf8').replace(/numberOfThreads = \d+/, 'numberOfThreads = 2'));
    fs.writeFileSync(path.join(dir, 'fabric-server-launcher.properties'), `serverJar=${path.join(ROOT, 'server/server.jar').replace(/\\/g, '/')}\n`);
}
const server = spawn(path.join(ROOT, 'runtime/java/bin/java.exe'), ['-Xms512M', FAR ? '-Xmx10G' : '-Xmx2500M', '-jar', FAR ? path.join(kit, 'launch.jar') : path.join(ROOT, 'server/server.jar'), 'nogui'], { cwd: dir, windowsHide: true });
const log = fs.createWriteStream(path.join(dir, 'server.log'));
const cmd = c => server.stdin.write(c + '\n');
let up = false;
server.stdout.on('data', d => {
    log.write(d);
    if (!up && String(d).includes('Done (')) {
        up = true;
        for (const c of LIVE ? ['gamerule sendCommandFeedback true', 'gamerule playersSleepingPercentage 1'] : ['time set 2500', 'gamerule doDaylightCycle false', 'gamerule doWeatherCycle false', 'gamerule sendCommandFeedback false', 'gamerule doMobSpawning false', 'gamerule randomTickSpeed 0', 'gamerule doFireTick false', 'gamerule announceAdvancements false']) cmd(c);
        fs.writeFileSync(path.join(dir, 'up'), String(Date.now()));
        console.log('up');
    }
});
server.on('exit', code => { try { fs.rmSync(path.join(dir, 'up')); } catch { /* never came up */ } console.log('closed', code); process.exit(0); });
setInterval(() => {
    const f = path.join(dir, 'console.txt'), s = path.join(dir, 'stop');
    if (fs.existsSync(f)) try { const all = fs.readFileSync(f, 'utf8'); fs.rmSync(f); all.split('\n').filter(Boolean).forEach(cmd); } catch { /* being written: next time */ }
    if (fs.existsSync(s)) { fs.rmSync(s); cmd('stop'); }
}, 300);
