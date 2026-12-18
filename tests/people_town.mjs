// Lays the finished blocks of a town into a test world, so people can be tried without building it again.
// Usage: node tests/people_town.mjs <world> <town dir with now.bin>
import fs from 'fs'; import path from 'path'; import { createRequire } from 'module';
const { Land } = await import('../mindcraft/src/agent/building/land.js'), [world, dir] = process.argv.slice(2), registry = createRequire(new URL('../mindcraft/package.json', import.meta.url))('prismarine-registry')('1.21.6');
const now = Land.load(registry, path.join(dir, 'now')), S = now.size, LOW = 40, TALL = 170, seen = new Uint8Array(now.ids.length), I = (a, b, c) => (a * S + b) * TALL + c, names = new Map();
const text = id => { if (!names.has(id)) { const b = now.Block.fromStateId(id, 0), p = Object.entries(b.getProperties()); names.set(id, b.name + (p.length ? `[${p.map(([k, v]) => `${k}=${v}`).join(',')}]` : '')); } return names.get(id); };
const lines = [];
for (let a = 0; a < S; a += 16) for (let b = 0; b < S; b += 16) for (let c = 0; c < TALL; c += 85) lines.push(`fill ${now.x0 + a} ${LOW + c} ${now.z0 + b} ${now.x0 + Math.min(S, a + 16) - 1} ${LOW + c + 84} ${now.z0 + Math.min(S, b + 16) - 1} air strict`);
for (let a = 0; a < S; a++) for (let b = 0; b < S; b++) for (let c = 0; c < TALL; c++) { // boxes of the same block, as big as they go
    const i = I(a, b, c), id = now.ids[i];
    if (!id || seen[i] || text(id) === 'air') continue;
    let h = 1, d = 1, w = 1;
    while (c + h < TALL && now.ids[i + h] === id && !seen[i + h]) h++;
    const rowFits = (x, z) => { for (let k = 0; k < h; k++) { const j = I(x, z, c + k); if (now.ids[j] !== id || seen[j]) return false; } return true; };
    while (b + d < S && d < 30 && rowFits(a, b + d)) d++;
    grow: while (a + w < S && w * d * h < 20000 / 2 && w < 30) { for (let k = 0; k < d; k++) if (!rowFits(a + w, b + k)) break grow; w++; }
    for (let x = 0; x < w; x++) for (let z = 0; z < d; z++) for (let y = 0; y < h; y++) seen[I(a + x, b + z, c + y)] = 1;
    const at = [now.x0 + a, LOW + c, now.z0 + b];
    lines.push(w * d * h === 1 ? `setblock ${at.join(' ')} ${text(id)} strict` : `fill ${at.join(' ')} ${at[0] + w - 1} ${at[1] + h - 1} ${at[2] + d - 1} ${text(id)} strict`);
}
const run = path.resolve(`swarm/runs/${world}`), home = path.join(run, 'world/datapacks/lay/data/lay/function');
fs.mkdirSync(home, { recursive: true });
fs.writeFileSync(path.join(run, 'world/datapacks/lay/pack.mcmeta'), JSON.stringify({ pack: { pack_format: 80, description: 'test' } }));
const N = 8000, parts = Math.ceil(lines.length / N);
for (let p = 0; p < parts; p++) fs.writeFileSync(path.join(home, `p${p}.mcfunction`), lines.slice(p * N, p * N + N).join('\n') + (p + 1 < parts ? `\nschedule function lay:p${p + 1} 2t\n` : '\nsay laid\n').replace('say laid', 'scoreboard objectives add laid dummy'));
console.log(lines.length, 'commands in', parts, 'parts');
fs.appendFileSync(path.join(run, 'console.txt'), `gamerule sendCommandFeedback true\nforceload add ${now.x0 - 8} ${now.z0 - 8} ${now.x0 + S + 7} ${now.z0 + S - 1}\nreload\nfunction lay:p0\n`);
