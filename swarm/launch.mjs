// Launch fresh Minecraft worlds and autogod bots, all on one Qwen4 seat.
// Usage: node swarm/launch.mjs [count=5] [--team] [--seed N] [--profile qwen4] [--name autogod] [--speed 1]
//   solo (default): one world per bot, independent seeds
//   --shared: one world to save memory, but every bot plays alone: no team, no notes, no chat, starts ~800 blocks apart
//   --team: every bot in ONE world, with shared team notes and quiet teammate chat (see mindcraft/src/agent/team.js)
// Writes swarm/runs/<runId>/ (worlds, logs, manifest.json). Stop with swarm/stop.mjs.
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { roleFor } from './roles.mjs';
import { execFileSync } from 'child_process';
import { writeArenaPack } from './arena-pack.mjs';
import { NODE, PORT_OFFSET, warpEnv } from './platform.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim(); // bump it with every fix, so the ledger can tell before from after
const JAR = path.join(ROOT, 'server', 'server.jar');
const MINDCRAFT = path.join(ROOT, 'mindcraft');

const MC_PORT = 55920 + PORT_OFFSET, MIND_PORT = 8090 + PORT_OFFSET;
const GOAL = 'Your long-term goal is to beat Minecraft: kill the Ender Dragon. ' +
    'Work up the tech tree step by step (wood, crafting table, wooden then stone tools, food, shelter at night, iron, diamonds, ' +
    'nether portal, blaze rods, ender pearls, eyes of ender, stronghold, the End). ' +
    'Survival rules that come first: always carry food (hunt animals early, cook meat in a furnace), make a bed as soon as you can (3 wool from sheep + 3 planks), ' +
    'and be in a bed or sealed underground before night. Never go back to a place where you drowned or burned. ' +
    'Start now by using !goal with that objective, then keep working without waiting for players.';

const args = process.argv.slice(2);
const team = args.includes('--team');
const oneWorld = team || args.includes('--shared');
const flag = (name, def) => args.includes(name) ? args[args.indexOf(name) + 1] : def;
const BASE_PROFILE = path.join(MINDCRAFT, 'profiles', `${flag('--profile', 'qwen4')}.json`);
const botName = flag('--name', 'autogod');
const speed = Number(flag('--speed', 1)); // 3 = server and bots run 3x faster than real time
const fixedSeed = flag('--seed', null); // e.g. from seedcheck.mjs
const count = Number(args.find((a, i) => !a.startsWith('--') && !['--seed', '--profile', '--name', '--speed'].includes(args[i - 1])) || 5);
const TEAM_GOAL = ' You are on a team in this world with other bots chasing the same goal. Split the work between you (for example food and beds, mining, the portal), ' +
    'keep a shared chest at base, write base, chest, portal and hazard coordinates and lessons with !teamNote, ' +
    'pick up items a teammate dropped when they died, and use !teamSay only when a teammate must act on something.';
const runId = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const runDir = path.join(ROOT, 'swarm', 'runs', runId);
fs.mkdirSync(runDir, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));
const detached = (cmd, args, cwd, logFile, env = {}) => {
    const out = fs.openSync(logFile, 'a');
    const child = spawn(cmd, args, { cwd, detached: true, stdio: ['ignore', out, out], env: { ...process.env, ...env }, windowsHide: true });
    child.unref();
    return child.pid;
};

const manifest = { runId, started: new Date().toISOString(), team, speed, instances: [] };
const worlds = [];

for (let i = 1; i <= (oneWorld ? 1 : count); i++) {
    const dir = path.join(runDir, `world-${i}`);
    fs.mkdirSync(dir, { recursive: true });
    const seed = fixedSeed ?? String(Math.floor(Math.random() * 2 ** 48));
    fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
    // optional private op list (gitignored) so a human can spectate without restarting the server
    const ops = path.join(ROOT, 'config', 'ops.json');
    if (fs.existsSync(ops)) fs.copyFileSync(ops, path.join(dir, 'ops.json'));
    if (speed > 1) {
        // a datapack sets the tick rate on load, so no operator account or rcon is needed
        const pack = path.join(dir, 'world', 'datapacks', 'speed');
        fs.mkdirSync(path.join(pack, 'data', 'swarm', 'function'), { recursive: true });
        fs.mkdirSync(path.join(pack, 'data', 'minecraft', 'tags', 'function'), { recursive: true });
        fs.writeFileSync(path.join(pack, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: 80, description: 'swarm speed' } }));
        fs.writeFileSync(path.join(pack, 'data', 'swarm', 'function', 'speed.mcfunction'), `tick rate ${20 * speed}\n`);
        fs.writeFileSync(path.join(pack, 'data', 'minecraft', 'tags', 'function', 'load.json'), JSON.stringify({ values: ['swarm:speed'] }));
    }
    if (oneWorld && !team) writeArenaPack(dir, botName, count);
    fs.writeFileSync(path.join(dir, 'server.properties'), [
        'function-permission-level=3',
        'server-ip=127.0.0.1', `server-port=${MC_PORT + i}`, 'online-mode=false', 'enforce-secure-profile=false',
        `level-seed=${seed}`, 'difficulty=normal', 'gamemode=survival', 'spawn-protection=0',
        'view-distance=6', 'simulation-distance=4', 'allow-flight=true', 'sync-chunk-writes=false', `max-players=${count + 3}`, `motd=swarm ${runId} #${i}`,
    ].join('\n') + '\n');
    const ctrlPort = MC_PORT + i + 50;
    const pid = detached(NODE, [path.join(ROOT, 'swarm', 'host.mjs'), dir, String(ctrlPort), JAR, '-Xms2G', '-Xmx4G'], dir, path.join(dir, 'host.log'));
    manifest.ctrlPort = ctrlPort;
    worlds.push({ i, seed, mcPort: MC_PORT + i, dir, serverPid: pid });
    console.log(`world ${i}: seed ${seed}, port ${MC_PORT + i}, pid ${pid}`);
}

// one bot per world (solo), or every bot in world 1 (team). botDir holds each bot's own logs.
for (let i = 1; i <= count; i++) {
    const w = worlds[oneWorld ? 0 : i - 1];
    const botDir = oneWorld ? path.join(runDir, `bot-${i}`) : w.dir;
    fs.mkdirSync(botDir, { recursive: true });
    manifest.instances.push({ i, name: `${botName}_${i}`, seed: w.seed, mcPort: w.mcPort, mindPort: MIND_PORT + i, dir: w.dir, botDir, serverPid: (oneWorld && i > 1) ? null : w.serverPid });
}

// wait for every server to finish generating its world
for (const inst of worlds) {
    const log = path.join(inst.dir, 'server.log');
    for (let t = 0; t < 120; t++) {
        if (fs.existsSync(log) && fs.readFileSync(log, 'utf8').includes('Done (')) break;
        await sleep(2000);
    }
    console.log(`world ${inst.i}: ${fs.readFileSync(log, 'utf8').includes('Done (') ? 'up' : 'NOT UP'}`);
}

if (oneWorld && !team) execFileSync(NODE, [path.join(ROOT, 'swarm', 'place.mjs'), String(worlds[0].mcPort), botName, String(count)], { stdio: 'inherit', windowsHide: true });

// bot memory lives in mindcraft/bots/<name>; move the previous run's copy into that run so runs never mix
const prevRun = fs.existsSync(path.join(ROOT, 'swarm', 'runs', 'latest.txt')) && fs.readFileSync(path.join(ROOT, 'swarm', 'runs', 'latest.txt'), 'utf8').trim();
for (const inst of manifest.instances) {
    const mem = path.join(MINDCRAFT, 'bots', inst.name);
    if (prevRun && prevRun !== runId && fs.existsSync(mem)) {
        fs.mkdirSync(path.join(ROOT, 'swarm', 'runs', prevRun, 'bots'), { recursive: true });
        fs.renameSync(mem, path.join(ROOT, 'swarm', 'runs', prevRun, 'bots', inst.name));
    }
}

const base = JSON.parse(fs.readFileSync(BASE_PROFILE, 'utf8'));
const names = manifest.instances.map(inst => inst.name);
for (const inst of manifest.instances) {
    const profile = path.join(runDir, `${inst.name}.json`);
    fs.writeFileSync(profile, JSON.stringify({ ...base, name: inst.name }, null, 4));
    // survival base profile: 'assistant' (Mindcraft's default) has hunting off
    // 24 messages / 12-message chunks: memory summaries were 28% of seat time at 15/5
    // saved in the manifest so restart-bots.mjs brings bots back with the same settings
    inst.settings = { auto_open_ui: false, minecraft_version: '1.21.6', trace_file: path.join(inst.botDir, 'trace.jsonl'),
        base_profile: 'survival', max_messages: 24, summary_chunk_size: 18,
        reasoning_budget: 160, // thinking cap per step: unlimited, Qwen4 spent 290-500 tokens choosing one command
        // !inventory/!stats repeat what every prompt already shows (14% of actions); only the builder writes its own code,
        // because a hung !newAction script gets the whole bot process killed after 10 s
        blocked_actions: ['!checkBlueprint', '!checkBlueprintLevel', '!getBlueprint', '!getBlueprintLevel', '!inventory', '!stats', '!keepBase', '!buildTown', '!checkStorage', // a base keeper does not go for the dragon
            ...(team && roleFor(inst.i, names).role === 'builder' ? [] : ['!newAction', '!designBuilding', '!build'])],
        ...(team ? { team: names, team_notes_file: path.join(runDir, 'team-notes.md'), team_status_file: path.join(runDir, 'team-status.txt'),
            chat_ingame: false, narrate_behavior: false, ...roleFor(inst.i, names) } : {}),
        ...(oneWorld && !team ? { chat_ingame: false, narrate_behavior: false, only_chat_with: ['admin'] } : {}) };
    inst.botPid = detached(NODE, ['main.js'], MINDCRAFT, path.join(inst.botDir, 'bot.log'), {
        ...warpEnv(speed), ARENA_VERSION: VERSION,
        MINECRAFT_PORT: String(inst.mcPort),
        MINDSERVER_PORT: String(inst.mindPort),
        PROFILES: JSON.stringify([profile]),
        SETTINGS_JSON: JSON.stringify({ ...inst.settings, init_message: GOAL + (team ? TEAM_GOAL : oneWorld ? ' You play completely alone: nobody will help you or bring you anything.' : '') }),
    });
    console.log(`bot ${inst.name}: pid ${inst.botPid}`);
    await sleep(3000); // stagger logins and first LLM calls
}

fs.writeFileSync(path.join(runDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
fs.writeFileSync(path.join(ROOT, 'swarm', 'runs', 'latest.txt'), runId);
console.log(`run ${runId} launched: ${runDir}`);
