// Restart the bots of the latest swarm run (worlds keep running), headless, with their saved memory. All at once.
// Usage: node swarm/restart-bots.mjs [bot numbers, default all] [--why "reason for the leave log"]
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { NODE, killTree, portOwners, warpEnv } from './platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim(); // bump it with every fix, so the ledger can tell before from after
const MINDCRAFT = path.join(ROOT, 'mindcraft');
const RUNS = path.join(ROOT, 'swarm', 'runs');
const runId = fs.readFileSync(path.join(RUNS, 'latest.txt'), 'utf8').trim();
const manifestFile = path.join(RUNS, runId, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
const args = process.argv.slice(2), w = args.indexOf('--why');
const why = w < 0 ? `planned restart on v${VERSION}` : args.splice(w, 2)[1];
const pick = args.map(Number);
const chosen = manifest.instances.filter(inst => !pick.length || pick.includes(inst.i));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const save = () => fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2)); // the watchdog leaves a run alone for 60 s after this

save();
// the leave log reads this, so a restart we asked for is not mistaken for a bot dropping out
fs.appendFileSync(path.join(RUNS, runId, 'restarts.jsonl'), JSON.stringify({ t: Date.now(), names: chosen.map(i => i.name), why, version: VERSION }) + '\n');
for (const inst of chosen) {
    try { killTree(inst.botPid); } catch { /* already gone */ }
    // the manifest pid can be stale (a crashed restart overwrote it), so also kill whatever still holds this bot's MindServer port;
    // otherwise the new bot dies with EADDRINUSE and the old one keeps running old code
    for (const pid of portOwners(inst.mindPort)) {
        try { killTree(pid); } catch { /* already gone */ }
    }
}
await sleep(1500);
for (const inst of chosen) {
    const botDir = inst.botDir ?? inst.dir;
    const out = fs.openSync(path.join(botDir, 'bot.log'), 'a');
    const child = spawn(NODE, ['main.js'], {
        cwd: MINDCRAFT, detached: true, windowsHide: true, stdio: ['ignore', out, out],
        env: {
            ...process.env,
            ...warpEnv(manifest.speed), ARENA_VERSION: VERSION,
            MINECRAFT_PORT: String(inst.mcPort),
            MINDSERVER_PORT: String(inst.mindPort),
            PROFILES: JSON.stringify([path.join(RUNS, runId, `${inst.name}.json`)]),
            SETTINGS_JSON: JSON.stringify({
                // runs launched before settings were saved in the manifest get the solo defaults
                ...(inst.settings ?? { auto_open_ui: false, minecraft_version: '1.21.6', trace_file: path.join(botDir, 'trace.jsonl'),
                    base_profile: 'survival', max_messages: 24, summary_chunk_size: 12 }),
                init_message: 'You were restarted. Keep working toward your goal of killing the Ender Dragon: check your inventory, then use !goal to resume.',
                load_memory: true,
            }),
        },
    });
    child.unref();
    inst.botPid = child.pid;
    console.log(`bot ${inst.name}: pid ${child.pid}`);
}
save();
