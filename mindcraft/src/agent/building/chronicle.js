// The books of the realm: the true history of what Claude built, written from the files the harness keeps. Nothing here is made up:
// places come from towns/*/spec.json + place.json (or concept.json), the words from Claude's log, memory from memory.json.
// gather({ places, home }) reads it all, books(data, dir) returns [{ key, title, author, pages }] ready for written_book_content.
import fs from 'fs';
import path from 'path';

const read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const slug = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const when = ms => { const d = new Date(ms), h = d.getHours() % 12 || 12; return `${MONTH[d.getMonth()]} ${d.getDate()}, ${h}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`; };
// the font is narrow-ish: about 19 letters and 14 lines to a page, so cut by that and never lose a word
const WIDE = 20, LINES = 13;
const clean = t => String(t ?? '').replace(/\bn[i1]gg(?:er|a)s?\b/gi, '[word cut]').replace(/[—–]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\n\x20-\x7e -ɏ]/g, '').replace(/[ \t]+/g, ' ');
export function paginate(text) {
    const pages = []; let page = [], n = 0;
    const flush = () => { if (page.length) pages.push(page.join('\n').replace(/\n+$/, '')); page = []; n = 0; };
    for (const para of clean(text).split('\n')) {
        const rows = []; let row = '';
        for (let w of para.split(' ')) {
            while (w.length > WIDE) { if (row) { rows.push(row); row = ''; } rows.push(w.slice(0, WIDE)); w = w.slice(WIDE); }
            if (row && (row + ' ' + w).length > WIDE) { rows.push(row); row = w; } else row = row ? `${row} ${w}` : w;
        }
        rows.push(row);
        for (const r of rows) { if (n >= LINES) flush(); page.push(r); n++; }
    }
    flush();
    return pages.slice(0, 95);
}

// every line of the log with the day it happened on: the log only has clock times, so days are counted back from when the file was last written
function logLines(file) {
    let raw; try { raw = fs.readFileSync(file, 'utf8').split('\n'); } catch { return []; }
    const rows = [];
    for (const l of raw) { const m = l.match(/^(\d\d):(\d\d):(\d\d) (.*)$/); if (m) rows.push({ sec: +m[1] * 3600 + +m[2] * 60 + +m[3], rest: m[4] }); }
    const end = new Date(fs.statSync(file).mtimeMs); end.setHours(0, 0, 0, 0);
    let day = 0;
    for (let i = rows.length - 1; i >= 0; i--) { if (i < rows.length - 1 && rows[i].sec > rows[i + 1].sec + 600) day++; rows[i].ts = new Date(end.getFullYear(), end.getMonth(), end.getDate() - day).getTime() + rows[i].sec * 1000; }
    const out = [];
    for (const r of rows) {
        const m = r.rest.match(/^(?:<([^>]+)> (.*?)|EVENT: (.*?)) -> [\d.]+s (\{.*)$/s);
        if (!m) continue;
        let reply; try { reply = JSON.parse(m[4]); } catch { reply = { do: [...m[4].matchAll(/\{"a":"(\w+)"(?:,"(?:name|project|place|target)":"([^"]*)")?/g)].map(x => ({ a: x[1], name: x[2] })) }; } // long orders are cut off in the log: what is left of them still names the order
        out.push({ ts: r.ts, who: m[1] || null, text: m[1] ? m[2] : null, event: m[3] || null, say: [].concat(reply.say || []), orders: [].concat(reply.do || []).filter(o => o && o.a) });
    }
    return out;
}
const QUIET = new Set(['look', 'read', 'names', 'come', 'follow', 'sit', 'goto', 'command']);
function phrase(o) {
    const k = [o.name, o.project, o.place, o.town, o.target, o.who, o.wish, o.to].find(v => typeof v === 'string' && v);
    return `${o.a}${o.a === 'road' ? ` ${o.from || 'nearest'} to ${o.to}` : k ? ` ${k}` : ''}`.replace(/\s+/g, ' ').slice(0, 70);
}

export function gather({ places, home, logFile }) {
    const log = logLines(logFile || path.join(home, 'log.txt')), memory = read(path.join(home, 'memory.json')) || [];
    const placesList = [];
    for (const d of fs.existsSync(places) ? fs.readdirSync(places) : []) {
        const dir = path.join(places, d), spec = read(path.join(dir, 'spec.json')), concept = read(path.join(dir, 'concept.json')), place = read(path.join(dir, 'place.json')), box = read(path.join(dir, 'box.json'));
        if (!(spec?.parts || concept) || !(place || box)) continue; // a try that never got land is not history
        let text = ''; try { text = fs.readFileSync(path.join(dir, 'log.txt'), 'utf8'); } catch { /* none */ }
        const rows = text.trim().split('\n'), gone = /is gone\s*$/.test(rows.at(-1) || ''), doneLine = (rows.filter(r => /\] DONE: /.test(r) && !/is gone|stands on real land/.test(r)).at(-1) || '').replace(/^.*?\] DONE: /, '');
        const st = fs.statSync(path.join(dir, spec ? 'spec.json' : 'concept.json'));
        let goneAt = 0; if (gone) try { goneAt = fs.statSync(path.join(dir, 'log.txt')).mtimeMs; } catch { /* none */ }
        placesList.push({ dir, slug: d, kind: spec ? (spec.parts.some(p => p.machine) ? 'quarter' : 'project') : 'town', name: spec?.name || concept.name, spec, concept, place, box, gone, goneAt, doneLine, born: st.birthtimeMs || st.ctimeMs, finished: spec?.done || concept ? st.mtimeMs : 0, wish: concept ? (() => { try { return fs.readFileSync(path.join(dir, 'wish.txt'), 'utf8').trim(); } catch { return ''; } })() : '' });
    }
    // two folders of one name: the dead one is only history
    return { places: placesList.sort((a, b) => a.born - b.born), log, memory };
}

const orderFor = (p, log) => { // the log line that made this place: the nearest order with its name before the files were made
    const hits = log.filter(e => e.orders.some(o => (o.a === 'project' || o.a === 'quarter' || o.a === 'cave') && slug(o.name) === slug(p.name)) && e.ts <= p.born + 60000).sort((a, b) => b.ts - a.ts);
    return hits.find(e => e.ts > p.born - 3 * 3600e3) || null;
};
const first = (t, n) => { const s = String(t || '').replace(/\s+/g, ' ').trim(), m = s.match(/^.*?[.!?](?=\s|$)/); return (m && m[0].length <= n ? m[0] : s.slice(0, n).replace(/\s\S*$/, '') + (s.length > n ? '...' : '')); };

function placeBook(p, data) {
    const t = [p.name.toUpperCase()], by = orderFor(p, data.log), size = p.box ? `${p.box.x1 - p.box.x0 + 1} by ${p.box.z1 - p.box.z0 + 1} blocks across` : '';
    t.push(`${p.kind === 'town' ? 'A town' : p.kind === 'quarter' ? 'A quarter' : 'A project'} built by Claude and his crew.`);
    if (by?.who) t.push(`Ordered ${when(by.ts)}. ${by.who} asked: "${by.text.slice(0, 160)}"`); else if (by?.event) t.push(`Ordered ${when(by.ts)} by Claude on his own, after a message from the harness.`); else t.push(`Started ${when(p.born)}. The log does not show who asked.`);
    if (p.gone) t.push(`Torn down ${when(p.goneAt)}.`); else if (p.finished && (p.spec?.done || p.concept)) t.push(`Finished ${when(p.finished)}.`); else t.push('Not finished when this was written.');
    const at = p.place ? `${p.place.x} ${p.place.y} ${p.place.z}` : p.box ? `${p.box.x0} ${p.box.z0}` : '';
    t.push(`${at ? `Stands at ${at} (north west corner). ` : ''}${size}.`.replace(/ \.$/, '.'));
    if (p.spec) t.push(`Builders: ${p.spec.helpers ?? 'unknown'}. Drawing cost: $${(+p.spec.cost || 0).toFixed(2)}.`);
    if (p.doneLine) t.push(`Result: ${first(p.doneLine, 260)}`);
    if (p.spec?.why) t.push(`Why: ${p.spec.why}`);
    if (p.concept?.style || p.spec?.style) t.push(`Style: ${p.concept?.style || p.spec.style}`);
    if (p.wish) t.push(`The wish: ${p.wish.slice(0, 200)}`);
    if (p.spec) { t.push(`PARTS (${p.spec.parts.length})`); for (const q of p.spec.parts) t.push(`${q.name}${q.machine ? ` (a working ${q.machine} machine)` : q.size ? `, ${q.size.join(' x ')}` : ''}${q.what && !q.machine ? `: ${first(q.what, 140)}` : ''}`); }
    else { const b = Object.values(p.concept.buildings || {}); t.push(`BUILDINGS (${b.length})`); t.push(b.map(x => x.name).filter(Boolean).slice(0, 40).join(', ')); }
    return { key: `place_${p.slug}`, title: p.name, pages: paginate(t.join('\n')) };
}
function timelineBook(data) {
    const ev = [];
    for (const e of data.log) for (const o of e.orders) if (!QUIET.has(o.a)) ev.push({ ts: e.ts, t: `${e.who ? `${e.who} asked, Claude ordered` : 'Claude ordered'}: ${phrase(o)}` });
    for (const p of data.places) { if (p.finished && (p.spec?.done || p.concept)) ev.push({ ts: p.finished, t: `${p.name} was finished.` }); if (p.gone) ev.push({ ts: p.goneAt, t: `${p.name} was torn down.` }); }
    ev.sort((a, b) => a.ts - b.ts);
    const stands = data.places.filter(p => !p.gone), cut = ev.slice(-110), lines = [`THE CHRONICLE OF THE REALM`, ev.length ? `From ${when(ev[0].ts)} to ${when(ev.at(-1).ts)}.` : '', `${stands.length} places stand, ${data.places.length - stands.length} were torn down. ${ev.length} entries${cut.length < ev.length ? `, the last ${cut.length} here` : ''}.`, ''];
    let day = '';
    for (const e of cut) { const dd = new Date(e.ts), key = `${MONTH[dd.getMonth()]} ${dd.getDate()}`; if (key !== day) { day = key; lines.push(`-- ${key} --`); } lines.push(`${when(e.ts).split(', ')[1]} ${e.t}`); }
    return { key: 'timeline', title: 'Chronicle of the Realm', pages: paginate(lines.join('\n')) };
}
function wordsBook(data) {
    const talk = data.log.filter(e => e.who), who = Object.entries(talk.reduce((m, e) => (m[e.who] = (m[e.who] || 0) + 1, m), {})).sort((a, b) => b[1] - a[1])[0]?.[0] || 'the player';
    const asks = talk.filter(e => e.orders.some(o => !QUIET.has(o.a))), rest = talk.filter(e => !asks.includes(e) && e.text.length >= 28).slice(-30);
    const t = [`WORDS OF ${who.toUpperCase()}`, `${talk.length} lines said to Claude, from ${talk.length ? when(talk[0].ts) : 'never'} on. What came before a build, and the rest.`, '', 'ASKED, AND BUILT'];
    for (const e of asks) t.push(`${when(e.ts)}: "${e.text.slice(0, 200)}" Claude did: ${e.orders.filter(o => !QUIET.has(o.a)).map(phrase).join('; ')}`);
    t.push('', 'ALSO SAID'); for (const e of rest) t.push(`${when(e.ts)}: "${e.text.slice(0, 200)}"`);
    return { key: 'words', title: `Words of ${who}`.slice(0, 32), pages: paginate(t.join('\n')) };
}
function memoryBook(data) {
    const t = ["CLAUDE'S MEMORY", `The last ${data.memory.length} things he kept in mind, oldest first.`, ''];
    for (const m of data.memory) t.push(String(m).replace(/^you: /, 'I said: '), '');
    return { key: 'memory', title: "Claude's Memory", pages: paginate(t.join('\n')) };
}

// the books of one realm; the book of `dir`'s own place comes first, then the three of the realm, then the rest newest first
export function books(data, dir = '') {
    const mine = data.places.find(p => path.resolve(p.dir) === path.resolve(dir || '.')), rest = data.places.filter(p => !p.gone && p !== mine && !data.places.some(o => !o.gone && o !== p && slug(o.name) === slug(p.name) && (o === mine || o.born > p.born))).sort((a, b) => b.born - a.born);
    return [...(mine && !mine.gone ? [placeBook(mine, data)] : []), timelineBook(data), wordsBook(data), memoryBook(data), ...rest.map(p => placeBook(p, data))].map(b => ({ ...b, author: 'Claude', pages: b.pages.length ? b.pages : ['(nothing to tell)'] }));
}
