// Everything the arena board shows, worked out from facts on disk: the server's saved advancements and stats,
// each bot's trace (decisions, results, deaths) and its state.json. Nothing here is a model's opinion.
import fs from 'fs';
import path from 'path';
import { followPresence, hint, newPresence, writeLeaves } from './presence.mjs';
import { newLedger, note, ranked, writeLedger } from './bugs.mjs';
import { LADDER, RUNS, latestRunId, loadManifest, scoreInstance } from './ladder.mjs';

const FAIL = /fail|could not|couldn't|cannot|can't|unable|no path|nopath|don't have|do not have|not enough|not find|no .* found|blocked|timed out|stopped:|error|never received|not a valid|invalid|too far/i;
const KIND = [['gather', /collect|digDown|pickup/i], ['craft', /craft|smelt|furnace/i], ['fight', /attack|defend|kill/i], ['search', /search|nearby|entities|craftable/i],
    ['move', /goTo|moveAway|follow|surface|rememberHere/i], ['wait', /stay|goToBed|sleep/i], ['build', /place|build|newAction/i]];
const median = a => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const clean = s => String(s || '').replace(/^Action output:\s*/i, '').replace(/\s+/g, ' ').trim();
// same failure, different numbers = one row in the failure list
const failKey = (cmd, res) => {
    const parts = clean(res).split(/(?<=[.!])\s+/).filter(p => FAIL.test(p));
    return `${cmd}  ${(parts.at(-1) || clean(res)).replace(/-?\d+(\.\d+)?/g, 'N').slice(0, 110)}`;
};

// a later rung that can't happen without the earlier one (nothing smelts without a furnace) bounds its time
const at = name => LADDER.findIndex(l => l.rung === name);
const NEEDS = [['iron ore', 'iron ingot'], ['furnace', 'iron ingot'], ['wooden pickaxe', 'cobblestone'], ['crafting table', 'wooden pickaxe'], ['log', 'crafting table'], ['diamond', 'diamond pickaxe']].map(p => p.map(at));

let run = null; // { id, manifest, bots: {name: digest}, firsts }

function load() {
    const id = latestRunId();
    if (run?.id === id) return run;
    const manifest = loadManifest(id), file = path.join(RUNS, id, 'rungs.json');
    let firsts = {};
    try { firsts = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* new run */ }
    run = { id, manifest, file, firsts, bots: {}, scores: {}, ledger: newLedger(id), presence: newPresence(manifest.started), leftAt: {} };
    for (const i of manifest.instances) run.bots[i.name] = { offset: 0, rest: '', first: 0, llm: 0, errors: 0, cost: 0, ms: 0, log: [], fails: {}, kinds: {}, acts: 0, failed: 0, lostMs: 0, deaths: [], restarts: 0, pending: null };
    return run;
}

// read only what each trace gained since last time: they grow by megabytes
function follow(inst, d) {
    const file = path.join(inst.botDir, 'trace.jsonl');
    let size;
    try { size = fs.statSync(file).size; } catch { return; }
    const fd = fs.openSync(file, 'r');
    while (d.offset < size) {
        const buf = Buffer.alloc(Math.min(4 << 20, size - d.offset));
        const n = fs.readSync(fd, buf, 0, buf.length, d.offset);
        if (!n) break;
        d.offset += n;
        const at = buf.lastIndexOf(10, n - 1);
        const whole = at < 0 ? null : Buffer.concat([d.restBuf ?? Buffer.alloc(0), buf.subarray(0, at)]).toString('utf8');
        d.restBuf = at < 0 ? Buffer.concat([d.restBuf ?? Buffer.alloc(0), buf.subarray(0, n)]) : Buffer.from(buf.subarray(at + 1, n));
        if (whole) for (const line of whole.split('\n')) {
            let e;
            try { e = JSON.parse(line); } catch { continue; } // cut line
            take(d, e);
            hint(run.presence, inst.name, e);
            note(run.ledger, inst.name, e, `${path.basename(inst.botDir)}/trace.jsonl`);
        }
    }
    fs.closeSync(fd);
}

function take(d, e) {
    const t = Date.parse(e.ts);
    if (e.event === 'llm') {
        d.first ||= t; d.llm++; d.cost += e.cost_usd || 0; d.ms += e.ms || 0; d.last = t;
        if (/^You are a minecraft bot named/.test(e.messages?.[0]?.content)) return; // a memory note, not a move
        d.pending = { t, said: clean(String(e.response).replace(/!\w+(\([^)]*\))?/g, '')).slice(0, 260), call: (String(e.response).match(/!\w+(\([^)]*\))?/) || [''])[0] };
        d.log.push(d.pending);
        if (d.log.length > 60) d.log.shift();
    } else if (e.event === 'llm_error') d.errors++;
    else if (e.event === 'left_game') { const f = d.fails['Haiku forgot it was playing (asked again)'] ||= { n: 0, ms: 0, last: 0 }; f.n++; f.last = t; }
    else if (e.event === 'kill') d.restarts++;
    else if (e.event === 'action') {
        const ms = d.pending && !d.pending.result ? t - d.pending.t : 0;
        const bad = FAIL.test(e.result || '');
        d.acts++;
        const kind = (KIND.find(([, re]) => re.test(e.command)) || ['other'])[0];
        d.kinds[kind] = (d.kinds[kind] || 0) + ms;
        if (bad) {
            d.failed++; d.lostMs += ms;
            const k = failKey(e.command, e.result), f = d.fails[k] ||= { n: 0, ms: 0, last: 0 };
            f.n++; f.ms += ms; f.last = t;
        }
        if (d.pending && !d.pending.result) Object.assign(d.pending, { result: clean(e.result).slice(0, 320), bad, ms });
        else d.log.push({ t, said: '', call: e.command, result: clean(e.result).slice(0, 320), bad, ms });
    } else if (e.event === 'death' && !/^\d/.test(e.cause)) d.deaths.push({ t, cause: e.cause, before: e.before, log: d.log.slice(-6).map(x => ({ ...x })) });
}

// ladder scores come from the server's save files, so only re-read them after a save
export function rescore() {
    const r = load(), now = Date.now();
    let changed = false;
    for (const inst of r.manifest.instances) {
        const s = scoreInstance(inst);
        if (s.rung === undefined || !s.passed) continue;
        r.scores[inst.name] = s;
        const f = r.firsts[inst.name] ||= {};
        // advancements carry their own time; the rest are timed by the first save that shows them
        s.passed.forEach((ok, i) => { const t = s.at[i] || now; if (ok && (!f[i] || t < f[i])) { f[i] = t; changed = true; } });
        for (const [early, late] of NEEDS) if (f[early] && f[late] && f[late] < f[early]) { f[early] = f[late]; changed = true; }
    }
    if (changed) fs.writeFileSync(r.file, JSON.stringify(r.firsts));
}

const causeOf = c => /drown/.test(c) ? 'drowned' : /lava/.test(c) ? 'lava' : /fire|flames|burn/.test(c) ? 'fire' : /fell|ground/.test(c) ? 'fall' : /starv/.test(c) ? 'starved'
    : /blown up|blew up/.test(c) ? 'creeper' : (c.match(/by (?:an? )?([A-Z]\w+(?: [A-Z]\w+)?)/) || [, c])[1].toLowerCase();

const plans = dir => { try { return fs.readFileSync(path.join(dir, 'restarts.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)); } catch { return []; } };
// the version a bot ran when it left: the last full restart before that moment
const versionAt = (dir, t) => plans(dir).filter(p => p.version && p.t < t).at(-1)?.version ?? null;

export function arena() {
    const r = load(), now = Date.now();
    r.manifest = loadManifest(r.id) || r.manifest;
    for (const inst of r.manifest.instances) follow(inst, r.bots[inst.name]);
    const runDir = path.join(RUNS, r.id);
    let settled = 0;
    followPresence(r.presence, runDir, r.manifest.instances[0].dir, new Set(r.manifest.instances.map(i => i.name)), l => {
        settled++;
        if (!l.planned) note(r.ledger, l.bot, { ts: new Date(l.t).toISOString(), event: 'left', why: l.why, server: l.said, doing: l.doing, awayS: l.awayS, version: versionAt(runDir, l.t) }, 'leaves.jsonl');
    });
    if (settled) writeLeaves(r.presence, runDir);
    const lastPlan = plans(runDir).filter(p => p.names.length === r.manifest.instances.length).at(-1)?.t ?? 0;
    const drops = r.presence.leaves.filter(l => l.done && !l.planned && l.t > lastPlan);
    const starts = Object.values(r.bots).map(b => b.first).filter(Boolean);
    const t0 = starts.length ? Math.min(...starts) : Date.parse(r.manifest.started);
    const min = t => t ? Math.max(0, (t - t0) / 60000) : null;

    const bots = r.manifest.instances.map(inst => {
        const d = r.bots[inst.name], s = r.scores[inst.name] || {}, first = r.firsts[inst.name] || {};
        let state = null;
        try { state = JSON.parse(fs.readFileSync(path.join(inst.botDir, 'state.json'), 'utf8')); } catch { /* being replaced, or not up yet */ }
        const times = LADDER.map((_, i) => s.passed?.[i] ? min(first[i]) : null);
        const next = LADDER.findIndex((_, i) => !s.passed?.[i]);
        const topFail = Object.entries(d.fails).filter(([, f]) => now - f.last < 10 * 60000).sort((a, b) => b[1].n - a[1].n)[0];
        return {
            i: inst.i, name: inst.name, points: s.points || 0, rung: s.rung ?? -1, passed: s.passed || [], times, lastMilestone: Math.max(0, ...times.filter(Number.isFinite)),
            next: LADDER[next]?.rung, online: !!state && now - state.t < 15000, state, deaths: d.deaths.length, restarts: d.restarts, decisions: d.llm, errors: d.errors, cost: d.cost,
            failShare: d.acts ? d.failed / d.acts : 0, lostMin: d.lostMs / 60000, acts: d.acts, kinds: d.kinds, stuckOn: topFail && topFail[1].n >= 3 ? { what: topFail[0], n: topFail[1].n } : null,
            doing: d.log.at(-1) || null, log: d.log.slice(-25).reverse(),
        };
    }).sort((a, b) => b.points - a.points || b.rung - a.rung || a.lastMilestone - b.lastMilestone || a.i - b.i);

    const steps = LADDER.map((l, i) => {
        const done = bots.filter(b => b.passed[i]);
        return { rung: l.rung, phase: l.phase, n: done.length, median: median(done.map(b => b.times[i])), best: done.length ? Math.min(...done.map(b => b.times[i])) : null,
            first: done.sort((a, b) => a.times[i] - b.times[i])[0]?.name ?? null };
    });

    const deaths = Object.entries(r.bots).flatMap(([name, d]) => d.deaths.map(x => ({ ...x, bot: name, min: min(x.t), kind: causeOf(x.cause) }))).sort((a, b) => b.t - a.t);
    const causes = {};
    for (const d of deaths) (causes[d.kind] ||= { n: 0, night: 0, bare: 0 }).n++, causes[d.kind].night += d.before?.night ? 1 : 0, causes[d.kind].bare += d.before && !d.before.armor.length ? 1 : 0;

    const T = r.ledger.time, share = k => T.total ? Math.round(100 * T[k] / T.total) : 0;

    return { run: r.id, now, minutes: min(now), stopped: !!r.manifest.stopped, ladder: LADDER.map(l => l.rung), phases: LADDER.map(l => l.phase), bots, steps, why: why(bots),
        deaths: deaths.slice(0, 60), causes: Object.entries(causes).map(([kind, c]) => ({ kind, ...c })).sort((a, b) => b.n - a.n),
        bugs: ranked(r.ledger.bugs, r.ledger.play).slice(0, 16).map(x => ({ id: x.id, kind: x.kind, title: x.title, n: x.n, bots: Object.keys(x.bots).length, min: x.minutes, status: x.status, before: x.before, after: x.after, example: x.examples.at(-1) })),
        time: { action: share('action'), reflex: share('reflex'), thinking: share('thinking') },
        leaves: { since: lastPlan ? (now - lastPlan) / 60000 : min(now), n: drops.length, last: drops.slice(-5).reverse().map(l => ({ bot: l.bot, t: l.t, why: l.why, awayS: l.awayS })) },
        totals: { deaths: deaths.length, cost: bots.reduce((n, b) => n + b.cost, 0), online: bots.filter(b => b.online).length, errors: bots.reduce((n, b) => n + b.errors, 0) } };
}

// the leader against the middle bot, in plain numbers
function why(bots) {
    const a = bots[0], rest = bots.slice(1);
    if (!a?.points || rest.length < 2) return null;
    const mid = f => median(rest.map(f));
    const gaps = LADDER.map((l, i) => { const m = median(rest.map(b => b.times[i])); return { rung: l.rung, lead: a.times[i], mid: m, n: rest.filter(b => b.passed[i]).length }; })
        .filter(g => g.lead !== null);
    const facts = [
        { what: 'milestones', lead: a.points, mid: mid(b => b.points) },
        { what: 'deaths', lead: a.deaths, mid: mid(b => b.deaths), low: true },
        { what: 'actions that failed', lead: Math.round(a.failShare * 100), mid: Math.round(mid(b => b.failShare) * 100), unit: '%', low: true },
        { what: 'minutes lost to failed actions', lead: +a.lostMin.toFixed(1), mid: +mid(b => b.lostMin).toFixed(1), low: true },
        { what: 'decisions made', lead: a.decisions, mid: mid(b => b.decisions) },
    ];
    for (const k of ['gather', 'craft', 'fight', 'search', 'wait']) {
        const share = b => { const sum = Object.values(b.kinds).reduce((n, v) => n + v, 0); return sum ? Math.round(100 * (b.kinds[k] || 0) / sum) : 0; };
        facts.push({ what: `time spent: ${k}`, lead: share(a), mid: mid(share), unit: '%', neutral: true });
    }
    const ahead = gaps.filter(g => g.mid !== null).map(g => ({ ...g, by: g.mid - g.lead })).sort((x, y) => y.by - x.by)[0];
    const only = gaps.filter(g => g.n <= Math.max(1, rest.length * 0.15)).map(g => g.rung);
    return { name: a.name, facts, gaps, ahead: ahead?.by >= 1 ? ahead : null, only };
}

export const saveLedger = () => writeLedger(load().ledger);
