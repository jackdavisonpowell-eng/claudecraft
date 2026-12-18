// Live ladder scoreboard page for the latest swarm run: http://localhost:3100 (refreshes every 10 s).
// Usage: node swarm/board.mjs
import http from 'http';
import { PORT_OFFSET } from './platform.mjs';
import { LADDER, latestRunId, scoreRun } from './ladder.mjs';

const PORT = 3100 + PORT_OFFSET;
const TITLE = process.env.BOARD_TITLE || 'autogod // ladder';
const PAGE = Date.now(); // bumps on every board restart so open windows reload themselves

const page = `<!doctype html><html><head><meta charset="utf-8"><title>${TITLE}</title>
<style>
  body { background:#000; color:#fff; font:15px/1.35 Consolas, monospace; margin:18px 22px; }
  h1 { font:italic 900 26px 'Segoe UI', sans-serif; letter-spacing:.04em; margin:0; text-transform:uppercase; }
  .meta { color:#aaa; font-style:italic; margin:4px 0 16px; }
  .row { border-top:1px solid #333; padding:10px 0; }
  .top { display:flex; gap:16px; align-items:baseline; }
  .name { font:italic 800 18px 'Segoe UI', sans-serif; width:120px; }
  .rung { font-size:22px; font-weight:700; width:70px; }
  .what { font:italic 700 16px 'Segoe UI', sans-serif; text-transform:uppercase; width:170px; }
  .bar { letter-spacing:2px; font-size:16px; }
  .small { color:#bbb; margin-top:3px; }
  .said { color:#ddd; font-style:italic; margin-top:3px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .lead .name::before { content:'▶ '; }
  .teamrow { border-top:3px double #fff; border-bottom:3px double #fff; }
  .teamrow .name { text-decoration:underline; }
  h2 { font:italic 900 18px 'Segoe UI', sans-serif; text-transform:uppercase; margin:22px 0 6px; }
  .ev { padding:2px 0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .ev .t { color:#999; }
  .ev.death .k::before { content:'✝ DIED '; font-weight:700; }
  .ev.advancement .k::before { content:'★ '; }
</style></head><body>
<h1>${TITLE}</h1><div class="meta" id="meta">loading…</div><div class="meta" id="legend"></div><div id="rows"></div><h2>events</h2><div id="events"></div>
<script>
const LADDER = ${JSON.stringify(LADDER.map(r => r.rung))};
const PHASES = ${JSON.stringify(LADDER.map(r => r.phase))};
const PAGE = ${PAGE};
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'})[c]);
async function tick() {
  try {
    const d = await (await fetch('/api')).json();
    if (d.ladderSize !== LADDER.length || d.page !== PAGE) return location.reload(); // board.mjs restarted with new code
    const start = new Date(d.started), mins = t => Math.round((new Date(t) - start) / 60000);
    document.getElementById('meta').textContent =
      'run ' + d.runId + '  ·  +' + mins(Date.now()) + ' min  ·  server saves, up to 5 min behind';
document.getElementById('legend').textContent = 'phases: ' + [...new Set(PHASES)].join(' / ');
    const best = Math.max(...d.rows.filter(r => !r.team).map(r => r.rung));
    document.getElementById('rows').innerHTML = d.rows.map(r => {
      const bar = LADDER.map((_, i) => (i && PHASES[i] !== PHASES[i - 1] ? ' ' : '') + (r.passed?.[i] ? '■' : '□')).join('');
      return '<div class="row' + (r.team ? ' teamrow' : (r.rung === best && best >= 0 ? ' lead' : '')) + '">' +
        '<div class="top"><span class="name">' + esc(r.name) + (r.role ? '<br><small>' + esc(r.role).toUpperCase() + '</small>' : '') + '</span>' +
        '<span class="rung">' + (r.rung + 1) + '/' + LADDER.length + '</span>' +
        '<span class="what">' + esc(r.rung >= 0 ? LADDER[r.rung] : '-') + '</span><span class="rung">' + (r.points ?? 0) + ' pts</span>' +
        '<span class="bar">' + bar + '</span></div>' +
        '<div class="small">reached at ' + (r.when ? mins(r.when) + ' min' : '-') +
        '  ·  deaths ' + (r.deaths ?? 0) + '  ·  kills ' + (r.kills ?? 0) + '  ·  restarts ' + (r.restarts ?? 0) + '</div>' +
        '<div class="said">“' + esc(r.lastSaid) + '”</div></div>';
    }).join('');
    document.getElementById('events').innerHTML = (d.events || []).map(e =>
      '<div class="ev ' + e.kind + '"><span class="t">' + e.time + '</span>  <b>' + esc(e.bot) + '</b>  <span class="k">' + esc(e.text) + '</span></div>').join('') || '<div class="ev">nothing yet</div>';
  } catch (e) { document.getElementById('meta').textContent = 'board offline: ' + e.message; }
}
tick(); setInterval(tick, 10000);
</script></body></html>`;

http.createServer((req, res) => {
    if (req.url === '/api') {
        try {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ...scoreRun(latestRunId()), ladderSize: LADDER.length, page: PAGE }));
        } catch (e) { res.writeHead(500); res.end(JSON.stringify({ error: e.message })); }
        return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page);
}).listen(PORT, '127.0.0.1', () => console.log(`ladder board on http://localhost:${PORT}`));
