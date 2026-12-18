// Who left the game, why, and how long they were gone. The server's own log says when; the bot's trace says why.
// Every leave goes to runs/<run>/leaves.jsonl and into the bug ledger. Only restarts we asked for don't count as bugs.
import fs from 'fs';
import path from 'path';

const LINE = /^\[(\d\d):(\d\d):(\d\d)\] \[[^\]]*\/INFO\]: (\w+) (joined the game|left the game|lost connection: (.*))$/;

export function newPresence(started) {
    const day = new Date(started); day.setHours(0, 0, 0, 0);
    return { offset: 0, rest: '', day: day.getTime(), clock: 0, bots: {}, leaves: [], hints: {}, doing: {} };
}

// remember the last thing a bot's trace said that could explain a leave
export function hint(P, name, e) {
    const t = Date.parse(e.ts), h = P.hints[name] ||= [];
    const why = e.event === 'kill' ? `bot stopped itself: ${e.reason}` : e.event === 'crash' ? `process crashed: ${e.message}` : e.event === 'kicked' ? `kicked: ${e.reason}`
        : e.event === 'perf' && e.worstLagMs > 10000 ? `process froze for ${Math.round(e.worstLagMs / 1000)} s` : e.event === 'process_exit' && e.why ? e.why : null;
    if (e.event === 'llm') { const c = String(e.response || '').match(/!\w+(\([^)]*\))?/); if (c) P.doing[name] = { t, cmd: c[0] }; }
    if (why) { h.push({ t, why: String(why).slice(0, 200) }); if (h.length > 20) h.shift(); }
}

// restart-bots.mjs writes one line per restart: { t, names, why }
function planned(runDir) {
    try { return fs.readFileSync(path.join(runDir, 'restarts.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)); } catch { return []; }
}

// a clean "Disconnected" hides the reason, so look for what the bot or our own scripts did around that moment
function explain(P, runDir, leave) {
    const ours = planned(runDir).find(r => r.names.includes(leave.bot) && leave.t > r.t - 5000 && leave.t < r.t + 90000);
    if (ours) return { why: ours.why, planned: !ours.why.startsWith('watchdog') };
    // a frozen process is dropped first and dies up to 2 minutes later
    const late = /timed out/i.test(leave.said || '') ? 120000 : 15000;
    const near = (P.hints[leave.bot] || []).filter(h => h.t > leave.t - 15000 && h.t < leave.t + late).at(-1);
    if (near) return { why: near.why, planned: false };
    return { why: /^disconnected$/i.test(leave.said || '') ? 'connection closed, reason unknown' : leave.said || 'unknown', planned: false };
}

// returns the leaves that are now settled: explained, and either back or gone for over 2 minutes
export function followPresence(P, runDir, worldDir, names, onLeave) {
    const file = path.join(worldDir, 'server.log');
    let size;
    try { size = fs.statSync(file).size; } catch { return; }
    if (size > P.offset) {
        const buf = Buffer.alloc(size - P.offset), fd = fs.openSync(file, 'r');
        fs.readSync(fd, buf, 0, buf.length, P.offset);
        fs.closeSync(fd);
        P.offset = size;
        const lines = (P.rest + buf.toString('utf8')).split(/\r?\n/);
        P.rest = lines.pop();
        for (const line of lines) {
            const m = line.match(LINE);
            if (!m || !names.has(m[4])) continue;
            const clock = (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000;
            if (clock < P.clock - 12 * 3600000) P.day += 86400000; // past midnight
            P.clock = clock;
            const t = P.day + clock, b = P.bots[m[4]] ||= { online: false, said: null, open: null };
            if (m[6] !== undefined) b.said = m[6];
            else if (m[5] === 'left the game') { b.online = false; b.open = { t, bot: m[4], doing: P.doing[m[4]]?.t < t ? P.doing[m[4]].cmd : null, said: b.said, back: null }; P.leaves.push(b.open); b.said = null; }
            else { b.online = true; if (b.open) { b.open.back = t; b.open = null; } }
        }
    }
    for (const l of P.leaves) {
        if (l.done || (!l.back && Date.now() - l.t < 120000) || Date.now() - l.t < 8000) continue;
        l.done = true;
        Object.assign(l, explain(P, runDir, l), { awayS: l.back ? Math.round((l.back - l.t) / 1000) : null });
        onLeave(l);
    }
}

export function writeLeaves(P, runDir) {
    fs.writeFileSync(path.join(runDir, 'leaves.jsonl'), P.leaves.filter(l => l.done).map(l => JSON.stringify({ ts: new Date(l.t).toISOString(), bot: l.bot, why: l.why, planned: l.planned, server: l.said, doing: l.doing, awayS: l.awayS })).join('\n') + '\n');
}
