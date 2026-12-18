// One helper draws one thing: writes the shapes, sees a picture of them, and puts right what looks bad.
import { portrait } from './look.js';
import { LiveClaude } from '../../models/claude_live.js';
import { loose, shapes, WORDS } from './shapes.js';

const SYSTEM = `You are a Minecraft builder who builds things people stop and look at. You describe what you build as a list of shapes, and a crew places it block by block in a creative world. You never use tools and never talk about code or files.

${WORDS}

How to build well:
- Get the silhouette right first: real proportions, curves and slopes, not a box with a label. Use the space you get.
- Then depth and detail: layers, trim in a second material, stairs and slabs for soft edges, things that stick out, light.
- Three to six materials that belong together. Everything hangs together, nothing floats.
- If people would go inside, make it hollow with a way in, floors two or three blocks apart at least, and something in the rooms.
Answer with the shapes only, inside one \`\`\` block.`;

// a correction names only the lines that change, the rest of the list is not written again
const patched = (text, answer, log) => {
    const edits = [...answer.matchAll(/<<<<*[ \t]*\n([\s\S]*?)\n?===+[ \t]*\n([\s\S]*?)\n?>>>+/g)], clean = l => l.trim().replace(/\s+/g, ' ');
    if (!edits.length) return /^\W*GOOD\b/i.test(answer.trim()) ? text : inside(answer);
    let lines = text.split('\n'), missed = 0;
    for (const [, a, b] of edits) {
        const old = a.split('\n').map(clean).filter(Boolean), now = b.split('\n').filter(l => l.trim());
        if (!old.length) { lines.push(...now); continue; }
        const at = lines.findIndex((_, i) => { let k = 0; for (let j = i; j < lines.length && k < old.length; j++) { const l = clean(lines[j]); if (!l) { if (j === i) return false; continue; } if (l !== old[k]) return false; k++; } return k === old.length; });
        if (at < 0) { missed++; continue; }
        let n = 0, k = 0; while (k < old.length) if (clean(lines[at + n++])) k++;
        lines.splice(at, n, ...now);
    }
    log(`${edits.length - missed} of ${edits.length} corrections fit`);
    return lines.join('\n');
};
const inside = text => (text.match(/```[a-z]*\n([\s\S]*?)```/i)?.[1] ?? text.replace(/```[a-z]*/gi, '')).trim();

// part = { name, what, size: [w, h, d] }; -> { text, cells, rounds } or null
export async function draw(part, { style = '', around = '', isBlock, dir, model = 'claude-haiku-5-5', rounds = 2, from = null, log = () => {} }) {
    const mind = new LiveClaude({ model, system: SYSTEM, role: 'draw' }), [w, h, d] = part.size, file = `${dir}/look-${part.name.replace(/\W+/g, '_').toLowerCase()}`;
    let best = null;
    try {
        let text = inside(await mind.ask(`Build: ${part.name}. ${part.what}\nSpace: x 0 to ${w - 1}, z 0 to ${d - 1}, up to y ${h}. ${part.y > 3 ? 'It floats high in the air: nothing is under it, y=0 is its lowest layer and people see it from below too. All of it is one piece' : 'It stands on flat ground at y=0'}${part.front ? `, its front looks ${part.front}` : ''}.${style ? `\nStyle of the whole place: ${style}` : ''}${around ? `\nAround it: ${around}` : ''}${from ? `\n\nIt stands already, made from these shapes:\n${from.text}\n\nThe owner wants this changed: ${from.change}\nKeep the rest. Send the whole list again.` : ''}`));
        for (let n = 0; n <= rounds; n++) {
            const r = shapes(text, { isBlock, room: [w, h, d] }), solid = r.cells.filter(c => c.block !== 'air'), hang = loose(r.cells, part.y > 3);
            if (solid.length > 20 && (!best || r.problems.length <= best.problems.length)) best = { text, cells: r.cells, problems: r.problems, rounds: n };
            log(`${part.name}: round ${n}, ${solid.length} blocks, ${r.problems.length} problems, ${hang.length} loose pieces`);
            if (n === rounds || (n && !r.problems.length && !hang.length)) break; // seen once, mended and clean: the last look of the whole place comes later anyway
            const issues = [...r.problems, ...hang.slice(0, 4).map(g => `${g.length} blocks of ${g[0].block} around ${g[0].x} ${g[0].y} ${g[0].z} hang in the air`)], pictures = solid.length > 20 ? await portrait(solid, file, { px: Math.max(4, Math.min(16, Math.round(900 / (w + d)))) }) : [];
            const answer = await mind.ask(`${pictures.length ? 'This is what it looks like, first from the south east (the south side is on the left, the east side on the right), then from the north west (north side left, west side right). Look at it honestly: would somebody know at once what it is? Are the proportions right? What looks flat, empty or clumsy?' : 'That gave almost no blocks.'}${issues.length ? `\nTo fix:\n- ${issues.join('\n- ')}` : ''}\n${solid.length > 20 ? `${n ? 'If it is really good now, answer only GOOD. Otherwise send' : 'Send'} only the corrections, never the whole list again. For each one copy the old lines exactly and write the new ones under them, like this:\n<<<\nold lines\n===\nnew lines\n>>>\nNothing above === adds the new lines at the end, nothing below it removes the old ones. Fix what is wrong and add the details that are missing.` : 'Send the whole improved list of shapes.'}`, pictures);
            if (/^\W*GOOD\b/i.test(answer.trim()) && !r.problems.length) break;
            text = patched(text, answer, m => log(`${part.name}: ${m}`));
        }
    } catch (err) { log(`${part.name}: ${err.message}`); } finally { mind.close(); }
    return best && { ...best, tokens: mind.tokens, cost: mind.cost };
}
