// Re-expand saved designs after a change to the roof or light code, without calling the model. Usage: node tools/redraw.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { parseDesign, expand } from '../mindcraft/src/agent/building/design.js';
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'designs');
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.txt'))) try {
    const d = parseDesign(fs.readFileSync(path.join(dir, f), 'utf8'));
    fs.writeFileSync(path.join(dir, f.replace('.txt', '.json')), JSON.stringify({ title: d.title, problems: [], cells: [...expand(d).cells.values()] }));
} catch (e) { console.log(f, e.message); }
