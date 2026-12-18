// Ask the model for a building and save the drawing, without touching a world.
// Usage: node tools/design.mjs "a small cabin for two" [out name] [--no-refs]
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { designBuilding, expand, materials, show } from '../mindcraft/src/agent/building/design.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MC = path.join(ROOT, 'mindcraft');
const data = createRequire(path.join(MC, 'package.json'))('minecraft-data')('1.21.6');
const { model: { url, model } } = JSON.parse(fs.readFileSync(path.join(MC, 'profiles', 'qwen4.json'), 'utf8'));
const [brief, name = 'design'] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const files = fs.readdirSync(path.join(MC, 'blueprints'));
const refs = process.argv.includes('--no-refs') ? [] : files.sort(() => Math.random() - 0.5).slice(0, 2).map(f => fs.readFileSync(path.join(MC, 'blueprints', f), 'utf8'));
let tokens = 0;
const ask = async (system, turns) => {
    const t1 = Date.now();
    const r = await fetch(`${url}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, max_tokens: 12000, reasoning_budget_tokens: 2500, messages: [{ role: 'system', content: system }, ...turns] }) });
    const j = await r.json();
    tokens += j.usage?.completion_tokens || 0;
    console.log(`  call: ${((Date.now() - t1) / 1000).toFixed(0)}s, ${j.usage?.completion_tokens} tokens (${j.usage?.completion_tokens_details?.reasoning_tokens ?? '?'} thinking), ${j.choices?.[0]?.finish_reason}`);
    return j.choices[0].message.content;
};
const t0 = Date.now();
const res = await designBuilding({ ask, brief, refs, isBlock: b => !!data.blocksByName[b], log: console.log });
console.log(`${((Date.now() - t0) / 1000).toFixed(0)}s, ${tokens} tokens, refs: ${refs.map(r => r.split('\n')[0]).join(' / ')}`);
if (!res) process.exit(1);
const out = path.join(ROOT, 'tools', 'designs');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, `${name}.txt`), show(res.design));
fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify({ title: res.design.title, problems: res.problems, cells: [...expand(res.design).cells.values()] }));
console.log(res.design.title, '| left:', res.problems.length, '|', JSON.stringify(materials(res.design)));
