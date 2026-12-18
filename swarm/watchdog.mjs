// Restart any bot of the latest run that has gone quiet (no LLM call for 5 min) or whose process died.
// Bots can stall silently: a mode interrupts an action, the self-prompt loop stops, and nothing restarts it.
// Usage: node swarm/watchdog.mjs   (runs until killed; log in runs/<run>/watchdog.log)
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { LADDER, scoreRun } from './ladder.mjs';
import { NODE } from './platform.mjs';
import { createRequire } from 'module';
const { io } = createRequire(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'mindcraft', 'package.json'))('socket.io-client');

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNS = path.join(HERE, 'runs');
const QUIET_MS = 5 * 60 * 1000;
const NUDGE_MS = 3 * 60 * 1000; // alive but not thinking: first just remind it of its goal
const NUDGE = 'You have been idle. Resume your goal now with !goal: beat Minecraft by killing the Ender Dragon.';
const lastNudge = {};
const CHECK_MS = 60 * 1000;
const GRACE_MS = 3 * 60 * 1000; // after a restart, give the bot time to log back in

const lastRestart = {};

function lastLlmTime(file) {
    try {
        // traces grow past 10 MB: the last 600 KB always holds a few whole lines
        const size = fs.statSync(file).size, buf = Buffer.alloc(Math.min(size, 600000)), fd = fs.openSync(file, 'r');
        fs.readSync(fd, buf, 0, buf.length, size - buf.length);
        fs.closeSync(fd);
        const lines = buf.toString('utf8').trimEnd().split('\n');
        for (let i = lines.length - 1; i >= 0; i--) {
            if (lines[i].includes('"event":"llm"')) return Date.parse(JSON.parse(lines[i]).ts);
        }
    } catch { /* no trace yet */ }
    return null;
}

// one line the bots see every step (mindcraft team.js readTeamStatus): rungs the team has, and the next ones
function writeTeamStatus(runId, runDir) {
    try {
        const team = scoreRun(runId).rows.find(r => r.team);
        const done = LADDER.filter((_, i) => team.passed[i]).map(r => r.rung);
        const next = LADDER.filter((_, i) => !team.passed[i]).slice(0, 3).map(r => r.rung);
        fs.writeFileSync(path.join(runDir, 'team-status.txt'),
            `team has ${done.length}/${LADDER.length} milestones (${done.join(', ') || 'none yet'}). Next for the team: ${next.join(', ')}.`);
    } catch { /* advancement files not written yet */ }
}

function alive(pid) {
    try { process.kill(pid, 0); return true; } catch { return false; }
}

function check() {
    const runId = fs.readFileSync(path.join(RUNS, 'latest.txt'), 'utf8').trim();
    const runDir = path.join(RUNS, runId);
    const manifest = JSON.parse(fs.readFileSync(path.join(runDir, 'manifest.json'), 'utf8'));
    if (manifest.stopped) return; // stop.mjs ended this run on purpose
    // a restart is in progress (restart-bots saves after each bot): don't race it
    if (Date.now() - fs.statSync(path.join(runDir, 'manifest.json')).mtimeMs < 60000) return;
    if (manifest.team) writeTeamStatus(runId, runDir);
    const log = line => fs.appendFileSync(path.join(runDir, 'watchdog.log'), `${new Date().toISOString()} ${line}\n`);
    const now = Date.now();
    const stale = [];
    for (const inst of manifest.instances) {
        if (now - (lastRestart[inst.name] || Date.parse(manifest.started)) < GRACE_MS) continue;
        const last = lastLlmTime(path.join(inst.botDir ?? inst.dir, 'trace.jsonl'));
        const quietFor = last ? now - last : Infinity;
        if (!alive(inst.botPid)) stale.push([inst, 'process gone']);
        else if (quietFor > QUIET_MS) stale.push([inst, `quiet ${Math.round(quietFor / 60000)} min`]);
        else if (quietFor > NUDGE_MS && now - (lastNudge[inst.name] || 0) > QUIET_MS) {
            lastNudge[inst.name] = now;
            log(`nudging ${inst.name}: quiet ${Math.round(quietFor / 60000)} min`);
            const sock = io(`http://localhost:${inst.mindPort}`);
            sock.on('connect', () => { sock.emit('send-message', inst.name, { from: 'admin', message: NUDGE }); setTimeout(() => sock.close(), 1000); });
            setTimeout(() => sock.close(), 5000);
        }
    }
    for (const [inst, why] of stale) {
        log(`restarting ${inst.name}: ${why}`);
        lastRestart[inst.name] = now;
        try { execFileSync(NODE, [path.join(HERE, 'restart-bots.mjs'), String(inst.i), '--why', `watchdog restarted it: ${why}`], { stdio: 'ignore', windowsHide: true }); }
        catch (err) { log(`restart of ${inst.name} failed: ${err.message}`); }
    }
}

console.log('watchdog running');
check();
setInterval(check, CHECK_MS);
