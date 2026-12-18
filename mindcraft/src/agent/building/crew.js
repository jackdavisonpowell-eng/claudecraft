// Many creative builders on one site. The plan says what every block should be; jobs say who does what; at the end
// everything is compared with the plan once more, because buildings, streets and gardens touch each other.
import { Flyer, right } from './creative.js';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const id = p => `${p.x},${p.y},${p.z}`;
const TILE = 20;

export class Site {
    constructor({ log = () => {} } = {}) { this.want = new Map(); this.jobs = []; this.log = log; this.open = true; this.results = []; }
    // later work wins over earlier work in the same place
    add(work, owner) { for (const w of work) this.want.set(id(w.pos), { ...w, owner }); }
    tiles(filter = () => true) {
        const tiles = new Map();
        for (const w of this.want.values()) { if (!filter(w)) continue; const k = `${Math.floor(w.pos.x / TILE)},${Math.floor(w.pos.z / TILE)}`; if (!tiles.has(k)) tiles.set(k, []); tiles.get(k).push(w); }
        return [...tiles.values()].map(work => ({ kind: 'ground', name: 'ground', work }));
    }
    job(j) { this.jobs.push(j); }
    ownedBy(owner) { return [...this.want.values()].filter(w => w.owner === owner); }
    take(pos) { // the nearest job of the most urgent kind
        if (!this.jobs.length) return null;
        const rank = j => (j.kind === 'ground' ? 0 : 1), low = Math.min(...this.jobs.map(rank));
        const far = j => { const p = j.work[0]?.pos; return p ? Math.hypot(p.x - pos.x, p.z - pos.z) : 0; };
        const job = this.jobs.filter(j => rank(j) === low).sort((a, b) => far(a) - far(b))[0];
        this.jobs.splice(this.jobs.indexOf(job), 1);
        return job;
    }
    async work(bot, { rate }) { // one builder, until the site closes
        const f = new Flyer(bot, { rate });
        this.flyers = [...(this.flyers || []), f];
        while (this.open || this.jobs.length) {
            const job = this.take(bot.entity.position);
            if (!job) { await sleep(500); continue; }
            this.busy = (this.busy || 0) + 1;
            const t = Date.now();
            try {
                const r = await f.build(job.work, { halted: () => bot.ended, tries: job.tries || 3 });
                const why = r.wrong.map(w => { const b = bot.blockAt(w.pos), p = b?.getProperties() || {}; return `${[w.block, w.facing, w.half, w.axis].filter(Boolean).join(' ')} is ${[b?.name, p.facing, p.half || p.type, p.axis].filter(Boolean).join(' ')}${process.env.WHERE ? ` at ${w.pos}` : ''}`; });
                this.results.push({ name: job.name, ...r, wrong: r.wrong.length, why });
                if (job.kind !== 'ground') this.log(`${bot.username} finished ${job.name}: ${r.done}/${r.total} in ${Math.round((Date.now() - t) / 1000)}s${why.length ? `; ${[...new Set(why)].slice(0, 5).join(', ')}` : ''}`);
                job.done?.(r);
            } catch (err) { this.log(`${bot.username} failed on ${job.name}: ${err.stack}`); job.done?.(null); }
            this.busy--;
            if (bot.ended) { if (!job.again) this.jobs.push({ ...job, again: true }); return; }
        }
    }
    async settled() { while (this.jobs.length || this.busy) await sleep(500); }
    get placed() { return (this.away || 0) + (this.flyers || []).reduce((s, f) => s + f.placed, 0); }
}
export { right };
