// Follows every bot by itself and says when one stops getting anywhere: averages hid a bot that sat in one hole for ten hours.
// Usage: node swarm/sessions.mjs          one look at the last 2 hours, then exit
//        node swarm/sessions.mjs --watch  keeps following, one line each time a bot gets stuck
import fs from 'fs';
import path from 'path';
import { RUNS, latestRunId } from './ladder.mjs';

const dir = path.join(RUNS, latestRunId()), watch = process.argv.includes('--watch');
const MIN = 60000, SPOT = 20 * MIN, BARE = 15 * MIN, CRAWL = 15 * MIN, AGAIN = 60 * MIN;
const bots = fs.readdirSync(dir).filter(d => /^bot-\d+$/.test(d)).sort((a, b) => a.slice(4) - b.slice(4))
    .map(d => ({ name: `solo_${d.slice(4)}`, file: path.join(dir, d, 'trace.jsonl'), at: null, rest: '', t: 0, spot: null, spotT: 0, bareT: 0, walks: [], told: {}, deaths: 0, cmd: '' }));
const mins = ms => `${Math.round(ms / MIN)} min`;

function take(b, e) {
    const t = Date.parse(e.ts); b.t = t;
    if (e.event === 'death') { b.deaths++; b.spot = null; b.walks = []; return; }
    if (e.event === 'llm') {
        const text = (e.messages || []).map(m => m.content).join('\n'), i = text.indexOf('\nINVENTORY');
        if (i >= 0) { if (/pickaxe: \d/.test(text.slice(i, i + 2500))) b.bareT = 0; else b.bareT ||= t; }
        b.cmd = (String(e.response).match(/!\w+(\([^)]*\))?/) || [''])[0];
        return;
    }
    if (e.event !== 'run' || !e.at) return;
    if (!b.spot || Math.max(...e.at.map((v, i) => Math.abs(v - b.spot[i]))) > 8) { b.spot = e.at; b.spotT = t; }
    if (/travel|goToCoordinates|findFortress/.test(e.label)) b.walks = [...b.walks, { t, ms: e.ms, moved: e.moved || 0 }].filter(w => t - w.t < CRAWL * 1.5);
}
function flags(b) {
    const out = {}, walked = b.walks.reduce((n, w) => n + w.ms, 0), went = b.walks.reduce((n, w) => n + w.moved, 0);
    if (b.spot && b.t - b.spotT > SPOT) out.spot = `in one spot for ${mins(b.t - b.spotT)}, at ${b.spot.join(', ')}`;
    if (b.bareT && b.t - b.bareT > BARE) out.bare = `no pickaxe for ${mins(b.t - b.bareT)}`;
    if (walked > CRAWL * 0.7 && went / (walked / 1000) < 0.4) out.crawl = `crawling: ${went} blocks in ${mins(walked)} of walking`;
    return out;
}
function read(b) {
    let size; try { size = fs.statSync(b.file).size; } catch { return; }
    if (b.at === null || size < b.at) { b.at = Math.max(0, size - 12e6); b.skip = b.at > 0; }
    const fd = fs.openSync(b.file, 'r'), buf = Buffer.alloc(size - b.at);
    fs.readSync(fd, buf, 0, buf.length, b.at); fs.closeSync(fd); b.at = size;
    const lines = (b.rest + buf.toString('utf8')).split('\n'); b.rest = lines.pop();
    if (b.skip) { lines.shift(); b.skip = false; }
    for (const l of lines) { if (!/"event":"(llm|run|death)"/.test(l.slice(0, 90))) continue; try { take(b, JSON.parse(l)); } catch { /* half a line */ } }
}
function look(first) {
    for (const b of bots) {
        read(b);
        const now = flags(b);
        for (const k of Object.keys(b.told)) if (!now[k]) delete b.told[k];
        const fresh = Object.entries(now).filter(([k]) => !(b.told[k] > Date.now() - AGAIN));
        for (const [k] of fresh) b.told[k] = Date.now();
        if (watch ? fresh.length : first) console.log(`${b.name}: ${Object.values(now).join('; ') || 'fine'}${b.cmd ? ` | doing ${b.cmd.slice(0, 60)}` : ''}`);
    }
}
look(true);
if (watch) setInterval(() => look(false), 2 * MIN);
