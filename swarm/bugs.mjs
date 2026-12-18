// Bug ledger: turns every bot's trace into a ranked list of problems, with evidence, and tells whether a fix worked
// by comparing how often a problem happens per hour of play before and after the version that fixed it.
// The board feeds it live and writes bugs/BUGS.md + bugs/ledger.json. By hand: node swarm/bugs.mjs [top N]
// Mark a fix in bugs/notes.json: { "<id>": { "fixed": "1.2.0", "note": "what was done" } }
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { RUNS } from './ladder.mjs';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bugs');
const FAIL = /fail|could not|couldn't|cannot|can't|unable|no path|nopath|don't have|do not have|not enough|not find|no .* found|blocked|timed out|stopped:|error|never received|not a valid|invalid|too far/i;
const RESTFUL = /stay|goToBed|sleep|shelter|cooking|follow/i; // allowed to take long and change nothing
const CUT_ERRORS = /digging aborted|pathstopped|goalchanged|path was stopped|goal was changed/i; // what a cut-off looks like from inside
export const norm = s => String(s || '').replace(/^Action output:\s*/i, '').replace(/solo_\d+|haiku_\d+|fast_\d+/g, 'BOT').replace(/-?\d+(\.\d+)?/g, 'N')
    .replace(/(collect|find any|craft an?|craft|smelt|harvest|place|break) (?:N )?[a-z]+(?:_[a-z_]+)?(?=[\s:.]|$)/g, '$1 <item>').replace(/\s+/g, ' ').trim();
const lastFail = s => norm(String(s || '').split(/(?<=[.!])\s+|\n/).filter(p => FAIL.test(p)).at(-1) || '').slice(0, 130);

export function newLedger(runId) { return { runId, bugs: {}, play: {}, time: { action: 0, reflex: 0, thinking: 0, total: 0 }, labels: {}, bots: {} }; }

export function note(L, bot, e, file) {
    const t = Date.parse(e.ts), late = e.event === 'left', b = L.bots[bot] ||= { version: '1.0.0', last: t, ran: false, same: 0, cmd: '', boots: false };
    const gap = late ? 0 : t - b.last;
    if (gap > 0 && gap < 300000) { L.play[b.version] = (L.play[b.version] || 0) + gap; L.time.total += gap; }
    b.last = Math.max(b.last, t);
    const add = (kind, title, ms = 0, detail = '') => {
        const id = crypto.createHash('md5').update(kind + title).digest('hex').slice(0, 6);
        const x = L.bugs[id] ||= { id, kind, title, n: 0, ms: 0, bots: {}, versions: {}, first: e.ts, last: e.ts, examples: [] };
        x.n++; x.ms += ms; x.bots[bot] = (x.bots[bot] || 0) + 1; const v = e.version && e.event !== 'boot' ? e.version : b.version; x.versions[v] = (x.versions[v] || 0) + 1; x.last = e.ts;
        x.examples.push({ bot, ts: e.ts, file, detail: String(detail).replace(/\s+/g, ' ').slice(0, 400) });
        if (x.examples.length > 4) x.examples.splice(1, 1); // the first one and the newest three
    };
    switch (e.event) {
    case 'boot': b.version = e.version; b.boots = true; break;
    case 'llm': {
        L.time.thinking += e.ms || 0;
        if (/^You are a minecraft bot named/.test(e.messages?.[0]?.content)) break;
        const cmd = (String(e.response).match(/!\w+(\([^)]*\))?/) || [''])[0];
        b.ran = false; b.asked = t;
        b.same = cmd && cmd === b.cmd ? b.same + 1 : 0;
        b.cmd = cmd;
        if (!cmd) add('model', 'answered without a command', e.ms, e.response);
        if (b.same === 3) add('loop', `same command 4 times in a row: ${cmd.split('(')[0]}`, 0, cmd);
        if (e.ms > 20000) add('slow', 'model took over 20 s to answer', e.ms, `${Math.round(e.ms / 1000)} s`);
        break;
    }
    case 'run': {
        const act = e.label.startsWith('action:'), label = e.label.replace(/^\w+:/, act ? '!' : 'reflex ');
        if (act) b.ran = true;
        L.time[act ? 'action' : 'reflex'] += e.ms;
        const l = L.labels[label] ||= { n: 0, ms: 0, bad: 0, cut: 0 };
        l.n++; l.ms += e.ms;
        // losing the same things again within 3 minutes means they came back: throwing out, picking up, throwing out...
        const lost = Object.entries(e.gained || {}).filter(([, d]) => d < 0).map(([k]) => k);
        if (label === '!discard' ? lost.length : !act && lost.length >= 3) { // using up a torch or some dirt is normal
            const before = (b.lost ||= {})[label];
            if (before && t - before.t < 180000 && lost.filter(k => before.names.includes(k)).length >= Math.min(2, before.names.length))
                add('loop', `${label} loses the same items again and again`, t - before.t, `${JSON.stringify(e.gained)} again after ${Math.round((t - before.t) / 1000)} s`);
            b.lost[label] = { t, names: lost };
        }
        const where = `at ${e.at?.join(',')} hp ${e.hp?.join('>')} moved ${e.moved} gained ${JSON.stringify(e.gained)} after ${Math.round(e.ms / 1000)} s. ${e.output}`;
        if (e.error && !(e.by && CUT_ERRORS.test(e.error.message))) { l.bad++; add('crash', `${label}: ${norm(e.error.message).slice(0, 110)}`, e.ms, `${e.error.stack?.slice(0, 3).join(' < ')} | ${where}`); }
        else if (e.timedout) { l.bad++; add('timeout', `${label} ran into its time limit`, e.ms, where); }
        else if (e.by) { l.cut++; add('cut off', `${label} cut off by ${e.by.replace(/^action:/, '!').replace(/^mode:/, 'reflex ')}`, e.ms, where); }
        else if (FAIL.test(e.output)) { l.bad++; add('failure', `${label}: ${lastFail(e.output)}`, e.ms, where); }
        else if (e.ms > 30000 && !Object.values(e.gained).some(n => n > 0) && (e.moved ?? 0) < 4 && !RESTFUL.test(e.label)) { l.bad++; add('wasted', `${label} "worked" for over 30 s and changed nothing`, e.ms, where); }
        break;
    }
    case 'action': // questions like !craftable never reach 'run', and neither did anything before version 1.1.0
        if (!b.ran && FAIL.test(e.result || '')) add('failure', `${e.command}: ${lastFail(e.result)}`, b.boots ? 0 : t - (b.asked || t), e.result);
        break;
    case 'dropped': add('wasted', e.why === 'that command does not exist' ? `made-up command ${e.command}` : `decision thrown away: ${e.why || 'a reflex or message took over first'}`, t - (b.asked || t), `${e.command}${e.during ? ' during ' + e.during : ''}`); break;
    case 'path': add('path', `path search ${e.status} during ${e.action || 'nothing'}`.replace(/action:/, '!').replace(/mode:/, 'reflex '), e.ms, `to ${e.goal} from ${e.from?.join(',')} standing on ${e.on} in ${e.inBlock}, ${e.visited} spots checked in ${e.ms} ms`); break;
    case 'stop_refused': add('hang', `${e.action} would not stop`.replace(/action:/, '!').replace(/mode:/, 'reflex '), 0, JSON.stringify({ ...e, ts: undefined, event: undefined })); break;
    case 'kill': add('restart', `bot killed itself: ${norm(e.reason).slice(0, 110)}`, 0, e.reason); break;
    case 'crash': add('crash', `process crash: ${norm(e.message).slice(0, 110)}`, 0, `${e.stack?.slice(0, 3).join(' < ')} during ${e.action}`); break;
    case 'kicked': add('restart', `kicked: ${norm(e.reason).slice(0, 110)}`, 0, e.reason); break;
    case 'left_game': add('model', 'Haiku forgot it was playing (asked again)', 0, e.response); break;
    case 'left': add('left', `left the game: ${norm(e.why).slice(0, 110)}`, (e.awayS ?? 120) * 1000, `${e.why}${e.doing ? `, while doing ${e.doing}` : ''}. Server said "${e.server}". ${e.awayS === null ? 'Still gone after 2 min' : `Back after ${e.awayS} s`}`); break;
    case 'llm_error': add('model', `model call failed: ${norm(e.error).slice(0, 90)}`, e.ms, e.error); break;
    case 'perf': if (e.worstLagMs > 1500) add('slow', 'bot process froze for over 1.5 s', e.worstLagMs, `${e.worstLagMs} ms, ${e.mb} MB, slowest path ${e.worstPathMs} ms`); break;
    case 'death': { if (/^\d/.test(e.cause)) break; // before 1.1.0 solo_1 also logged the deaths of solo_10 to solo_19
        const s = e.before; add('death', `died: ${norm(e.cause).replace(/ using .*/, '')}`, 0, s ? `${s.night ? 'night' : 'day'}, ${s.armor.length}/4 armor, holding ${s.held}, hunger ${s.food}, at ${s.pos}, doing ${s.action || 'nothing'}` : ''); }
    }
}

const vnum = v => String(v).split('.').reduce((n, x) => n * 1000 + Number(x || 0), 0);
const notes = () => { try { return JSON.parse(fs.readFileSync(path.join(OUT, 'notes.json'), 'utf8')); } catch { return {}; } };

// rate per hour of play by one bot, so versions and runs of different size compare fairly
export function verdict(x, play, fix) {
    const hours = keep => Object.entries(play).filter(([v]) => keep(v)).reduce((n, [, ms]) => n + ms / 3600000, 0);
    const count = keep => Object.entries(x.versions).filter(([v]) => keep(v)).reduce((n, [, c]) => n + c, 0);
    const all = hours(() => true), rate = all ? x.n / all : 0;
    if (!fix) return { status: 'open', rate };
    const old = v => vnum(v) < vnum(fix.fixed), now = v => !old(v);
    const before = hours(old) ? count(old) / hours(old) : null, after = hours(now) ? count(now) / hours(now) : null;
    const status = after === null || hours(now) < 1 ? 'fix being tested' : after === 0 ? 'fixed' : before && after < before * 0.5 ? 'better, not gone' : 'FIX DID NOT WORK';
    return { status, rate, before, after, fixed: fix.fixed, note: fix.note };
}

export function ranked(bugs, play) {
    const N = notes();
    // a death or a restart costs far more than the action it happened in: gear, distance and a fresh start
    const cost = x => x.ms / 60000 + (x.kind === 'death' ? 8 : x.kind === 'restart' || x.kind === 'left' ? 1 : x.kind === 'crash' ? 0.3 : 0) * x.n;
    return Object.values(bugs).map(x => ({ ...x, minutes: x.ms / 60000, cost: cost(x), ...verdict(x, play, N[x.id]) })).sort((a, b) => b.cost - a.cost || b.n - a.n);
}

// this run's numbers go next to its traces; the ledger adds up every run that has them
export function writeLedger(L) {
    fs.mkdirSync(OUT, { recursive: true });
    if (L) fs.writeFileSync(path.join(RUNS, L.runId, 'bugs.json'), JSON.stringify({ bugs: L.bugs, play: L.play, time: L.time, labels: L.labels }));
    const bugs = {}, play = {}, labels = {}, time = {};
    const runs = fs.readdirSync(RUNS).filter(d => fs.existsSync(path.join(RUNS, d, 'bugs.json'))).sort();
    for (const run of runs) {
        const r = JSON.parse(fs.readFileSync(path.join(RUNS, run, 'bugs.json'), 'utf8'));
        for (const [v, ms] of Object.entries(r.play)) play[v] = (play[v] || 0) + ms;
        for (const [k, v] of Object.entries(r.time)) time[k] = (time[k] || 0) + v;
        for (const [k, v] of Object.entries(r.labels)) { const l = labels[k] ||= { n: 0, ms: 0, bad: 0, cut: 0 }; for (const f in l) l[f] += v[f]; }
        for (const x of Object.values(r.bugs)) {
            const a = bugs[x.id] ||= { ...x, n: 0, ms: 0, bots: {}, versions: {}, examples: [], runs: [] };
            a.n += x.n; a.ms += x.ms; a.last = x.last; a.runs.push(run); a.examples = [...a.examples, ...x.examples].slice(-4);
            for (const [k, v] of Object.entries(x.bots)) a.bots[`${run}/${k}`] = v;
            for (const [k, v] of Object.entries(x.versions)) a.versions[k] = (a.versions[k] || 0) + v;
        }
    }
    const list = ranked(bugs, play), hours = Object.values(play).reduce((n, v) => n + v, 0) / 3600000;
    fs.writeFileSync(path.join(OUT, 'ledger.json'), JSON.stringify({ updated: new Date().toISOString(), hours, play, time, labels, bugs: list }, null, 1));
    const pct = k => time.total ? Math.round(100 * time[k] / time.total) : 0, r1 = x => x === null || x === undefined ? '-' : x.toFixed(2);
    const md = [`# Bug ledger`, '', `${hours.toFixed(1)} hours of bot play over ${runs.length} run(s), updated ${new Date().toLocaleString('en-US')}. Written by swarm/bugs.mjs, don't edit; mark fixes in notes.json.`,
        '', `Where a bot's time goes: ${pct('action')}% acting, ${pct('reflex')}% reflexes, ${pct('thinking')}% waiting for the model. These can overlap.`, '',
        '## Slowest actions', '', '| action | times | minutes | average s | failed | cut off |', '|---|---|---|---|---|---|',
        ...Object.entries(labels).sort((a, b) => b[1].ms - a[1].ms).slice(0, 15).map(([k, l]) => `| ${k} | ${l.n} | ${(l.ms / 60000).toFixed(1)} | ${(l.ms / l.n / 1000).toFixed(0)} | ${Math.round(100 * l.bad / l.n)}% | ${Math.round(100 * l.cut / l.n)}% |`),
        '', '## Problems, worst first', ''];
    for (const x of list.slice(0, 60)) {
        md.push(`### ${x.id} [${x.kind}] ${x.title}`, `${x.status}${x.note ? ` (v${x.fixed}: ${x.note})` : ''}. ${x.n} times, ${Object.keys(x.bots).length} bots, ${x.minutes.toFixed(1)} min lost, ${r1(x.rate)} per bot-hour${x.fixed ? `, before fix ${r1(x.before)}, after ${r1(x.after)}` : ''}. Versions: ${Object.entries(x.versions).map(([v, n]) => `${v}: ${n}`).join(', ')}.`,
            ...x.examples.slice(-2).map(s => `- ${s.bot} ${s.ts} (${s.file}): ${s.detail}`), '');
    }
    fs.writeFileSync(path.join(OUT, 'BUGS.md'), md.join('\n'));
    return list;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const top = Number(process.argv[2] || 25);
    for (const x of writeLedger(null).slice(0, top)) console.log(`${x.id} ${x.kind.padEnd(8)} ${String(x.n).padStart(4)}x ${String(Object.keys(x.bots).length).padStart(2)} bots ${x.minutes.toFixed(1).padStart(6)} min  ${x.status.padEnd(17)} ${x.title}`);
}
