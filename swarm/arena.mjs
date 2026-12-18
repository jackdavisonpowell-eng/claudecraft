// Arena board + director: http://localhost:3180
// Serves the live page, makes the server save every minute so scores stay fresh, keeps the in-game sidebar
// and the "leader" tag current, and moves the spectator camera when a bot is clicked.
// Usage: node swarm/arena.mjs
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { PORT_OFFSET } from './platform.mjs';
import { latestRunId, loadManifest } from './ladder.mjs';
import os from 'os';
import { arena, rescore, saveLedger } from './arena-data.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3100 + PORT_OFFSET;
const PAGE = Date.now();
let data = null, tick = null, lastLeader = null, shown = {}, watching = -1;

async function cmd(...lines) {
    const m = loadManifest(latestRunId());
    if (!m?.ctrlPort || m.stopped) return;
    await fetch(`http://127.0.0.1:${m.ctrlPort}/cmd`, { method: 'POST', headers: { 'x-arena': '1' }, body: lines.join('\n') }).catch(() => {});
}
function tickTime() { // "Average time per tick: 41.2ms" is the answer to `tick query`
    try {
        const f = path.join(loadManifest(latestRunId()).instances[0].dir, 'server.log'), size = fs.statSync(f).size, buf = Buffer.alloc(Math.min(size, 20000)), fd = fs.openSync(f, 'r');
        fs.readSync(fd, buf, 0, buf.length, size - buf.length); fs.closeSync(fd);
        return Number(buf.toString('utf8').match(/Average time per tick: ([\d.]+)ms/g)?.at(-1)?.match(/[\d.]+/)[0]) || null;
    } catch { return null; }
}
const look = n => cmd(`scoreboard players set @a[tag=seen] watching ${n}`, ...(n === 0 ? ['execute as @a[tag=seen] run spectate']
    : [`execute as @a[tag=seen] run function arena:${n < 0 ? 'cam_leader' : 'cam_' + n}`]));

function refresh() {
    try { data = { ...arena(), tick, page: PAGE, watching }; } catch (e) { console.error(new Date().toISOString(), e.message); return; }
    const lines = data.bots.filter(b => shown[b.name] !== b.points).map(b => { shown[b.name] = b.points; return `scoreboard players set ${b.name} ladder ${b.points}`; });
    const lead = data.bots[0];
    if (lead?.points && lead.name !== lastLeader) {
        lastLeader = lead.name;
        lines.push('tag @a remove leader', `tag ${lead.name} add leader`, `execute as @a[tag=seen,scores={watching=-1}] run function arena:cam_leader`);
    }
    if (lines.length) cmd(...lines);
}
// one line a minute about the machine and the world, to tell a slow bot from a slow server
let cpu = os.cpus();
function logPerf() {
    const now = os.cpus(), sum = (list, f) => list.reduce((n, c) => n + f(c.times), 0), all = t => t.user + t.nice + t.sys + t.idle + t.irq;
    const busy = 100 - 100 * (sum(now, t => t.idle) - sum(cpu, t => t.idle)) / Math.max(1, sum(now, all) - sum(cpu, all));
    cpu = now;
    if (!data || data.stopped) return;
    fs.appendFileSync(path.join(path.dirname(loadManifest(latestRunId()).instances[0].dir), 'perf.jsonl'), JSON.stringify({ ts: new Date().toISOString(), tickMs: tick, cpu: Math.round(busy),
        freeGB: +(os.freemem() / 2 ** 30).toFixed(1), online: data.totals.online, points: data.bots.reduce((n, b) => n + b.points, 0), deaths: data.totals.deaths, decisions: data.bots.reduce((n, b) => n + b.decisions, 0), cost: +data.totals.cost.toFixed(3) }) + '\n');
}
async function save() {
    await cmd('save-all', 'tick query', ...(lastLeader ? [`tag ${lastLeader} add leader`] : []));
    setTimeout(() => { tick = tickTime(); try { rescore(); } catch (e) { console.error(e.message); } refresh(); try { logPerf(); saveLedger(); } catch (e) { console.error('ledger:', e.message); } }, 4000);
}
try { rescore(); } catch { /* nothing saved yet */ }
refresh(); save();
setInterval(refresh, 5000);
setInterval(save, 60000);

http.createServer((req, res) => {
    if (req.method === 'POST' && req.url.startsWith('/watch/') && req.headers['x-arena'] === '1') {
        const n = Number(req.url.slice(7));
        if (Number.isInteger(n) && n >= -1 && n <= data.bots.length) { watching = n; look(n); data.watching = n; }
        return res.end('ok');
    }
    if (req.url === '/api') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(data)); }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(fs.readFileSync(path.join(HERE, 'arena.html')));
}).listen(PORT, '127.0.0.1', () => console.log(`arena board on http://localhost:${PORT}`));
