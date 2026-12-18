// A picture of one building, for a model that can see. tools/shot.py draws it with the game's own textures.
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { fileURLToPath } from 'url';
const SHOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../tools/shot.py');
const AROUND = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };

// `cells`: [{ x, y, z, block, facing?, half?, axis?, open? }]. -> png as base64: front left and back right side by side
export async function portrait(cells, file, { px = 16, max = 760 } = {}) {
    const solid = cells.filter(c => c.block !== 'air'), at = new Set(solid.map(c => `${c.x},${c.y},${c.z}`)), lo = ['x', 'y', 'z'].map(k => solid.reduce((m, c) => Math.min(m, c[k]), Infinity)), hi = ['x', 'z'].map(k => solid.reduce((m, c) => Math.max(m, c[k]), -Infinity));
    const palette = new Map(), blocks = [];
    for (const { x, y, z, block, facing, half, axis, open } of solid) {
        const p = { name: block, ...(facing && { facing }), ...(half && { half: /_door$/.test(block) ? (half === 'top' ? 'upper' : 'lower') : half }), ...(axis && { axis }), ...(open && { open }) };
        if (/_door$/.test(block) && !half && at.has(`${x},${y - 1},${z}`) && solid.some(c => c.x === x && c.z === z && c.y === y - 1 && c.block === block)) p.half = 'upper';
        if (/pane$|iron_bars|_wall$|fence$/.test(block)) for (const [side, [dx, dz]] of Object.entries(AROUND)) p[side] = at.has(`${x + dx},${y},${z + dz}`);
        const k = JSON.stringify(p);
        if (!palette.has(k)) palette.set(k, { n: palette.size, p });
        blocks.push([x - lo[0] + 1, y - lo[1], z - lo[2] + 1, palette.get(k).n]);
    }
    fs.writeFileSync(`${file}.json`, JSON.stringify({ w: hi[0] - lo[0] + 3, d: hi[1] - lo[2] + 3, palette: [...palette.values()].map(v => v.p), blocks }));
    const shots = await Promise.all([0, 2].map(turn => new Promise((ok, no) => execFile('python', [SHOT, `${file}.json`, `${file}-${turn}.png`, '--turn', String(turn), '--px', String(px), '--max', String(max), '--deep', '99'], { windowsHide: true, timeout: 120000 }, err => (err ? no(err) : ok(`${file}-${turn}.png`))))));
    fs.rmSync(`${file}.json`, { force: true });
    return shots.map(f => fs.readFileSync(f).toString('base64'));
}
