// One city, many scouts. Jack: "if I say everybody, let's build a city, they actually start working together".
// tools/city.mjs plans the place and opens a board with jobs; every scout of the crew with nothing else to do takes the
// nearest job, builds it, says it is done and takes the next one. A scout who leaves or is called away gives his job back.
import fs from 'fs';
import http from 'http';
import path from 'path';
import Vec3 from 'vec3';
import settings from '../settings.js';
import { Flyer } from './creative.js';
import { comeAlong } from './company.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
export const noteOf = crew => `.city-${crew[0]}.json`; // where the board of this crew is, in the bots folder
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

export class Board {
    constructor(site, { log = () => {}, name = 'city', note, crew = [], rate = 12, mend = null }) { Object.assign(this, { site, log, name, note, crew, rate, mend, out: new Map(), seen: new Map(), id: 0 }); }
    async open() {
        this.server = http.createServer((q, a) => {
            let body = '';
            q.on('data', d => { body += d; });
            q.on('end', () => {
                let r;
                try { r = this.answer(q.url, JSON.parse(body || '{}')); } catch (err) { this.log(`board: ${err.message}`); r = {}; }
                a.setHeader('content-type', 'application/json');
                a.end(JSON.stringify(r));
            });
        });
        await new Promise(ok => this.server.listen(0, '127.0.0.1', ok));
        fs.writeFileSync(this.note, JSON.stringify({ port: this.server.address().port, pid: process.pid, name: this.name, crew: this.crew, rate: this.rate, mend: !!this.mend }));
        this.sweep = setInterval(() => { for (const [id, o] of this.out) if (Date.now() - o.beat > 30000) { this.log(`${o.who} is gone, ${o.job.name} goes to somebody else`); this.back(id); } }, 5000);
    }
    back(id) { const o = this.out.get(id); if (!o) return; this.out.delete(id); this.site.busy--; this.site.jobs.unshift(o.job); }
    answer(url, m) {
        if (m.who) this.seen.set(m.who, Date.now());
        const o = this.out.get(m.id);
        if (url === '/take') {
            for (const [id, b] of this.out) if (b.who === m.who) this.back(id); // he came back without it
            if (!this.site.open && !this.site.jobs.length) return { closed: true };
            const job = this.site.take({ x: m.at[0], z: m.at[2] });
            if (!job) return {};
            this.site.busy = (this.site.busy || 0) + 1;
            this.out.set(++this.id, { job, who: m.who, t: Date.now(), beat: Date.now() });
            if (job.kind !== 'ground') this.log(`${m.who} starts on ${job.name}`);
            return { id: this.id, name: job.name, kind: job.kind, tries: job.tries || 3, work: job.work.map(({ pos, ...w }) => ({ ...w, at: [pos.x, pos.y, pos.z] })) };
        }
        if (!o || o.who !== m.who) return { gone: true };
        if (url === '/beat') { o.beat = Date.now(); return {}; }
        if (url === '/back') { this.back(m.id); return {}; }
        if (url === '/done') {
            this.out.delete(m.id);
            if (this.mend && m.left?.length) try { const bad = new Set(m.left); this.mend(o.job.work.filter(w => bad.has(`${w.pos.x},${w.pos.y},${w.pos.z}`))); } catch (err) { this.log(`mending: ${err.message}`); }
            this.site.away = (this.site.away || 0) + m.placed;
            this.site.results.push({ name: o.job.name, done: m.done, total: m.total, wrong: m.total - m.done, why: m.why || [] });
            if (o.job.kind !== 'ground') this.log(`${m.who} finished ${o.job.name}: ${m.done}/${m.total} in ${Math.round((Date.now() - o.t) / 1000)}s`);
            this.site.busy--;
            return {};
        }
        return {};
    }
    get workers() { return [...this.seen.values()].filter(t => Date.now() - t < 30000).length; }
    async close() { // long enough for everybody to ask once more and hear that it is over
        await sleep(4000);
        clearInterval(this.sweep);
        fs.rmSync(this.note, { force: true });
        this.server.close();
    }
}

// the boards that have this scout on their list, the newest first: a crew can be split over several places
function boardsFor(name) {
    const notes = fs.readdirSync('bots').filter(f => /^\.city-.*\.json$/.test(f)).map(f => { try { const p = path.join('bots', f); return { ...JSON.parse(fs.readFileSync(p, 'utf8')), when: fs.statSync(p).mtimeMs }; } catch { return null; } });
    return notes.filter(n => n && n.crew.includes(name) && alive(n.pid)).sort((a, b) => b.when - a.when);
}

// the scout's side: looks for a board every two seconds, and works as long as nobody wants something else from him
export function helpOut(agent) {
    const bot = agent.bot;
    const told = new Set();
    let busy = false, rest = 0, looked = 0, work_ = false;
    const needed = () => { if (Date.now() - looked > 1500) { looked = Date.now(); work_ = boardsFor(agent.name).length > 0; } return work_; };
    const company = comeAlong(bot, settings.port, { free: () => !busy && !needed() && agent.isIdle() }); // building goes before walking along
    setInterval(async () => {
        if (busy || !settings.crew?.length || Date.now() < rest || !agent.isIdle() || agent.drawing || bot.game?.gameMode !== 'creative') return;
        const [note] = boardsFor(agent.name);
        if (!note) return;
        busy = true;
        if (company.riding()) { await company.off(); await sleep(300); }
        if (!told.has(note.pid)) { told.add(note.pid); if (!settings.boss) bot.chat(`Helping with ${note.name}.`); }
        try { const r = await agent.actions.runAction('action:city', () => work(agent), { timeout: -1 }); if (r?.interrupted) rest = Date.now() + 60000; } // whoever called him gets a minute of his time
        catch (err) { console.error('city work:', err); rest = Date.now() + 10000; }
        busy = false;
    }, 2000);
}

async function work(agent) {
    const bot = agent.bot, physics = bot.physicsEnabled, f = new Flyer(bot, { rate: 12 });
    let note = null;
    const ask = async (url, m) => { const r = await fetch(`http://127.0.0.1:${note.port}${url}`, { method: 'POST', body: JSON.stringify({ who: agent.name, ...m }), signal: AbortSignal.timeout(15000) }); return r.json(); };
    try {
        while (!bot.interrupt_code) {
            // the newest place first; while nothing is to be done there, the older ones
            let job = null, open = false;
            for (const board of boardsFor(agent.name)) {
                note = board;
                const p = bot.entity.position;
                job = await ask('/take', { at: [p.x, p.y, p.z] }).catch(() => null); // null: the planner died or is starting again
                if (job?.id) break;
                open ||= !job?.closed;
            }
            if (!job?.id) { if (!open) break; await sleep(1000); continue; }
            f.rate = note.rate || 12;
            f.patience = note.mend ? 3000 : 12000; // the server lays what he cannot reach
            console.log(`city job ${job.id}: ${job.name}, ${job.work.length} blocks`);
            let gone = false;
            let deaf = 0; // a planner that died never says that the job is over
            const had = f.placed + (f.broken || 0), beat = setInterval(() => ask('/beat', { id: job.id }).then(r => { deaf = 0; gone ||= !!r.gone; }, () => { if (++deaf >= 2) gone = true; }), 5000);
            try {
                const r = await f.build(job.work.map(({ at, ...w }) => ({ ...w, pos: new Vec3(...at) })), { tries: note.mend ? Math.min(2, job.tries) : job.tries, halted: () => bot.interrupt_code || gone });
                if (bot.interrupt_code) await ask('/back', { id: job.id }).catch(() => {});
                else if (!gone) await ask('/done', { id: job.id, done: r.done, total: r.total, placed: f.placed + (f.broken || 0) - had, left: r.wrong.map(w => `${w.pos.x},${w.pos.y},${w.pos.z}`), why: r.wrong.slice(0, 200).map(w => `${w.block} is ${bot.blockAt(w.pos)?.name}`) }).catch(() => {});
            } finally { clearInterval(beat); }
        }
    } finally {
        bot._client.write('abilities', { flags: 0 });
        bot.physicsEnabled = physics;
    }
}
