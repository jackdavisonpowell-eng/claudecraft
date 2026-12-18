// The local seats (volta, pascal) as one pool: every call goes to the quickest free one, a seat that is down rests a minute.
// The switch is config/models.json, read again on every call, so a change counts at the next question without a restart.
// Change it with: node tools/seats.mjs all|volta|pascal|claude, brain sonnet|local, think N
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export const FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../config/models.json');
export const DEFAULT = {
    use: 'all', // all local seats, one seat by name ("volta"), a list ("volta,pascal"), or "claude" for the plan as before
    brain: 'local', // "sonnet": the brain alone stays on Claude while everything else is local
    think: 0, // thinking tokens per answer; 0 is the fastest
    draw: 'sonnet', // drawings, reviews and districts: "sonnet" or "haiku" keeps them on that Claude model (Qwen's and Haiku's buildings were too weak), "local" moves them too
    seats: { volta: { url: 'http://localhost:11460/v1' }, pascal: { url: 'http://localhost:11462/v1' }, pascal2: { url: 'http://localhost:11463/v1' } },
};
const realTimeout = globalThis.__real?.setTimeout ?? setTimeout; // swarm/warp.mjs speeds the bot's clock; model calls stay on real time

let cached = null, stamp = 0;
export function conf() {
    try {
        const t = fs.statSync(FILE).mtimeMs;
        if (t !== stamp) { cached = { ...DEFAULT, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; stamp = t; }
    } catch { cached ||= DEFAULT; }
    return cached;
}
// role "brain" may be kept on Claude by itself
export const local = role => { const c = conf(); return c.use !== 'claude' && !(role === 'brain' && c.brain === 'sonnet') && !(role === 'draw' && c.draw !== 'local'); };
// the Claude model a call uses: drawings go to Haiku while the rest is local, even the ones that used to ask for Sonnet
export const claudeModel = (role, model) => (role === 'draw' && conf().use !== 'claude' && conf().draw !== 'local' ? `claude-${conf().draw}-5-5` : model);

const state = new Map(); // name -> { busy, calls, tokens, ms, fails, rest }
const seatsNow = () => {
    const c = conf(), names = c.use === 'all' ? Object.keys(c.seats) : String(c.use).split(',').map(s => s.trim()).filter(n => c.seats[n]);
    return names.map(name => { if (!state.has(name)) state.set(name, { busy: 0, calls: 0, tokens: 0, ms: 0, fails: 0, rest: 0 }); return { name, ...c.seats[name], s: state.get(name) }; });
};
const pace = s => (s.ms ? s.tokens / s.ms : 1);
function pick(skip) {
    const all = seatsNow().filter(x => !skip.has(x.name));
    if (!all.length) return null;
    const up = all.filter(x => !(x.s.rest > Date.now()));
    // least busy first, then the quickest; a tie is random so separate programs don't all pile onto one seat
    return (up.length ? up : all).sort((a, b) => a.s.busy - b.s.busy || pace(b.s) - pace(a.s) || Math.random() - 0.5)[0];
}

// messages in the OpenAI shape; pictures as image_url parts. Returns { text, usage, seat, ms }
export async function chat(messages, { max = 8000, think = conf().think, timeout = 300000 } = {}) {
    const skip = new Set();
    let last;
    for (let tries = 0; tries < 3; tries++) {
        const seat = pick(skip);
        if (!seat) break;
        const { s } = seat, t = Date.now(), stop = new AbortController(), timer = realTimeout(() => stop.abort(), timeout);
        s.busy++;
        try {
            const r = await fetch(`${seat.url}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: stop.signal,
                body: JSON.stringify({ model: 'local', messages, max_tokens: max, chat_template_kwargs: { enable_thinking: think > 0 }, ...(think > 0 ? { reasoning_budget_tokens: think } : {}) }) });
            const j = await r.json(), text = j.choices?.[0]?.message?.content;
            if (!text) throw new Error(j.error?.message || `empty answer (${j.choices?.[0]?.finish_reason || r.status})`);
            const ms = Date.now() - t;
            s.calls++; s.tokens += j.usage?.completion_tokens || 0; s.ms += ms; s.fails = 0;
            return { text: text.replace(/[\s\S]*<\/think>/, '').trim(), usage: j.usage || {}, seat: seat.name, ms, finish: j.choices[0].finish_reason };
        } catch (err) {
            last = new Error(`${seat.name}: ${err.name === 'AbortError' ? 'took too long' : err.message}`);
            if (++s.fails >= 2) s.rest = Date.now() + 60000;
            skip.add(seat.name);
        } finally { clearTimeout(timer); s.busy--; }
    }
    throw last || new Error('no local seat is switched on');
}

export const stats = () => seatsNow().map(({ name, s }) => ({ name, calls: s.calls, busy: s.busy, tokPerSec: s.ms ? Math.round(s.tokens / s.ms * 1000) : null, resting: s.rest > Date.now() }));
