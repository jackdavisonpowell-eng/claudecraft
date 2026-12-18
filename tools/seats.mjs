// Which models the harness uses, switched live (running programs pick it up at their next question).
//   node tools/seats.mjs                 what is on, and how fast every local seat answers right now
//   node tools/seats.mjs all             every local seat at once (volta + pascal); also: volta, pascal, volta,pascal
//   node tools/seats.mjs claude          back on the Claude plan, as before
//   node tools/seats.mjs brain sonnet    the brain alone on Sonnet, everything else stays local ("brain local" undoes it)
//   node tools/seats.mjs draw sonnet     drawings on Claude Sonnet (the default); also "draw haiku", "draw local"
//   node tools/seats.mjs think 2000      let the local model think first (slower); 0 = fastest
import fs from 'fs';
import { FILE, DEFAULT, conf } from '../mindcraft/src/models/local_pool.js';

const c = { ...conf() }, [a, b] = process.argv.slice(2);
if (a === 'brain') c.brain = b === 'sonnet' ? 'sonnet' : 'local';
else if (a === 'draw') c.draw = ['local', 'haiku'].includes(b) ? b : 'sonnet';
else if (a === 'think') c.think = Math.max(0, +b || 0);
else if (a) {
    const names = a === 'all' || a === 'claude' ? [] : a.split(','), bad = names.filter(n => !c.seats[n]);
    if (bad.length) { console.log(`no seat called ${bad.join(', ')}; seats: ${Object.keys(c.seats).join(', ')}`); process.exit(1); }
    c.use = a;
}
if (a || !fs.existsSync(FILE)) fs.writeFileSync(FILE, JSON.stringify({ ...DEFAULT, ...c }, null, 1) + '\n');

console.log(`use: ${c.use}   brain: ${c.use === 'claude' ? 'sonnet' : c.brain}   drawings: ${c.use === 'claude' ? 'claude' : c.draw}   think: ${c.think}`);
if (c.use === 'claude') process.exit(0);
const on = c.use === 'all' ? Object.keys(c.seats) : c.use.split(',');
await Promise.all(Object.entries(c.seats).map(async ([name, { url }]) => {
    const t = Date.now();
    try {
        const r = await fetch(`${url}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20000),
            body: JSON.stringify({ model: 'local', messages: [{ role: 'user', content: 'Name five Minecraft blocks, one line.' }], max_tokens: 40, chat_template_kwargs: { enable_thinking: false } }) });
        const j = await r.json();
        if (!j.choices) throw new Error(j.error?.message || r.status);
        console.log(`  ${on.includes(name) ? 'ON ' : 'off'} ${name.padEnd(8)} up    ${Date.now() - t} ms  ${j.model}`);
    } catch (err) { console.log(`  ${on.includes(name) ? 'ON ' : 'off'} ${name.padEnd(8)} DOWN  ${err.name === 'TimeoutError' ? 'no answer in 20 s' : err.message}`); }
}));
