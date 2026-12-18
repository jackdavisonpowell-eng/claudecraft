// "Improve": Jack wants the scouts to polish what stands, not only to add more. A model looks at a picture of a building,
// says what looks worst, draws the building again with that put right, and the new one only goes up if it looks better.
import { show } from './design.js';

const pics = list => list.map(p => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${p}` } }));
const SEE = 'You are a strict architect who looks at pictures of Minecraft buildings. You only speak about what is in the picture. Anything you suggest has to be possible with whole blocks, stairs, slabs, panes and lamps.';

// -> { score, worst: [text] }
export async function critique(architects, { images, idea, concept, wish = '' }) {
    const text = await architects.ask(SEE, [{ role: 'user', content: [{ type: 'text', text: `Two views of one building, from the front left and from the back right: "${idea.name}", ${idea.what}\nStyle of the city: ${concept.style}${wish ? `\nThe owner asks: ${wish}` : ''}\n\nName the three things that look worst${wish ? ', the wish of the owner first' : ''}, one line each, starting with "- ": where it is and what to change. Think of depth in flat walls, the entrance, the base, the edge of the roof, window rhythm and light. Last line: SCORE: <1 to 10>` }, ...pics(images)] }], { think: 800, max: 3000, eyes: true });
    return { score: Number(text.match(/SCORE:\s*(\d+)/i)?.[1]) || 5, worst: text.split('\n').filter(l => /^\s*[-*\d]/.test(l) && !/SCORE/i.test(l)).map(l => l.replace(/^[\s\-*\d.)]+/, '').trim()).filter(Boolean).slice(0, 4) };
}

// Two pictures, one question. The order changes, so "the first one" is not an answer.
export async function better(architects, { before, after, idea, wish = '' }) {
    const flip = Math.random() < 0.5, text = await architects.ask(SEE, [{ role: 'user', content: [{ type: 'text', text: `Two versions of "${idea.name}", ${idea.what}${wish ? `\nThe owner asked for: ${wish}` : ''}\nVersion 1:` }, ...pics(flip ? after : before), { type: 'text', text: 'Version 2:' }, ...pics(flip ? before : after), { type: 'text', text: 'Which one is the better looking, more finished building? One sentence why, then the last line: BETTER: 1 or BETTER: 2' }] }], { think: 600, max: 2000, eyes: true });
    const n = Number(text.match(/BETTER:\s*\**\s*([12])/i)?.[1]);
    return { won: n ? (n === 1) === flip : false, why: text.split('\n')[0].slice(0, 200) };
}

export const order = (worst, wish) => `This building stands already. ${wish ? `The owner asks: ${wish}. ` : ''}An architect looked at it and wants this changed:\n- ${worst.join('\n- ')}\n\nDraw it again with that put right, as far as a drawing can do it. Keep its outline, its storeys, its door side and everything that works. Give flat walls depth with pillars that stand one block out, mark the entrance, and put furniture in rooms that are empty. Send the whole design.`;
export { show };

const SIDE = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] }, OTHER = { north: 'south', south: 'north', west: 'east', east: 'west' };

// Small parks in the dead spots between houses, and benches along the streets. -> blocks; marks what it takes in `use`
export function streetLife(map, town, P, { busy, parks = 14, benches = 40, seed = 1 }) {
    const { size, x0, z0, water } = map, I = (x, z) => x * size + z, out = [], mine = new Set();
    let s = seed * 7919 + 13;
    const rand = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
    const mix = list => { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } return list; };
    const put = (x, y, z, block, phase, more = {}) => out.push({ x: x0 + x, y, z: z0 + z, block, phase, ...more });
    const free = (x, z) => x > 4 && z > 4 && x < size - 5 && z < size - 5 && !town.use[I(x, z)] && !water[I(x, z)] && !mine.has(I(x, z)) && !busy(x0 + x, town.level[I(x, z)], z0 + z);
    const road = (x, z) => { const u = town.use[I(x, z)]; return u === 1 || u === 3; };
    const seat = P.step, floor = P.square, green = P.bush || 'azalea_leaves', lamp = P.lamp || 'lantern', cells = [];
    for (let x = 8; x < size - 8; x += 2) for (let z = 8; z < size - 8; z += 2) cells.push([x, z]);
    let n = 0;
    for (const [cx, cz] of mix(cells)) {
        if (n >= parks) break;
        const ys = [];
        let ok = true, near = false;
        for (let a = -3; a <= 3 && ok; a++) for (let b = -3; b <= 3; b++) { if (!free(cx + a, cz + b)) { ok = false; break; } ys.push(town.level[I(cx + a, cz + b)]); }
        if (!ok || Math.max(...ys) - Math.min(...ys) > 3) continue;
        for (let k = 4; k <= 10 && !near; k++) near = Object.values(SIDE).some(([dx, dz]) => road(cx + dx * k, cz + dz * k));
        if (!near) continue;
        const y = ys.sort((a, b) => a - b)[24], kind = n++ % 3;
        for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) {
            const x = cx + a, z = cz + b, was = town.level[I(x, z)], cross = Math.abs(a) <= 1 || Math.abs(b) <= 1, corner = Math.abs(a) === 3 && Math.abs(b) === 3;
            mine.add(I(x, z));
            for (let k = was; k < y; k++) put(x, k, z, 'dirt', 1);
            for (let k = y + 1; k <= y + 5; k++) put(x, k, z, 'air', 0, { natural: true });
            put(x, y, z, cross ? floor[(a + b + 12) % floor.length] : 'grass_block', 2);
            if (corner) { put(x, y + 1, z, P.lampFoot, 5); put(x, y + 2, z, lamp, 6); }
            else if (!cross && (Math.abs(a) === 3 || Math.abs(b) === 3)) put(x, y + 1, z, green, 5, { any: false });
            else if (!cross) put(x, y + 1, z, ['cornflower', 'oxeye_daisy', 'allium', 'azure_bluet'][Math.floor(rand() * 4)], 8);
        }
        if (kind === 0) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) put(cx + a, y + 1, cz + b, a || b ? P.fountain : 'water', a || b ? 5 : 8);
        else if (kind === 1 && P.log) { for (let k = 1; k <= 5; k++) put(cx, y + k, cz, P.log, 5); for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (let k = 4; k <= 6; k++) if ((a || b || k === 6) && Math.hypot(a, b, (k - 5) * 1.2) < 2.4) put(cx + a, y + k, cz + b, P.leaves || green, 6); }
        else { put(cx, y + 1, cz, P.squareTrim, 5); for (let k = 2; k <= 4; k++) put(cx, y + k, cz, P.lampFoot, 5); put(cx, y + 5, cz, P.lamp || 'glowstone', 6); }
        for (const [side, [dx, dz]] of Object.entries(SIDE)) if (kind) put(cx + dx * 2, y + 1, cz + dz * 2, seat, 6, { facing: OTHER[side] });
    }
    let m = 0;
    const seats = [];
    for (const [cx, cz] of mix([...town.use.keys()].filter(i => !town.use[i]).map(i => [Math.floor(i / size), i % size]))) {
        if (m >= benches) break;
        const way = Object.entries(SIDE).find(([, [dx, dz]]) => road(cx + dx, cz + dz));
        if (!way || seats.some(([a, b]) => Math.hypot(a - cx, b - cz) < 12)) continue;
        const [side, [dx, dz]] = way, along = [0, 1, 2, 3].map(k => [cx + (dx ? 0 : k), cz + (dz ? 0 : k)]), y = town.level[I(cx, cz)];
        if (!along.every(([x, z]) => free(x, z) && road(x + dx, z + dz) && town.level[I(x, z)] === y)) continue;
        along.forEach(([x, z], k) => {
            mine.add(I(x, z));
            if (k % 3) put(x, y + 1, z, seat, 6, { facing: OTHER[side] }); else { put(x, y + 1, z, P.squareTrim, 5); put(x, y + 2, z, green, 6); }
        });
        seats.push([cx, cz]);
        m++;
    }
    return { blocks: out, parks: n, benches: m, cells: mine };
}
