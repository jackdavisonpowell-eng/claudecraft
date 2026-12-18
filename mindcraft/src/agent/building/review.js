// The last look at a finished place. The helpers saw their own part alone and before it was built; here one pair of eyes sees
// everything where it really stands, next to the shapes it was made from and what the world refused, and puts right what is
// wrong with a few more shapes. (Idea: the critic of github.com/NoblerWorks-HQ/minecraft-agentic, MIT.)
import { LiveClaude } from '../../models/claude_live.js';
import { WORDS } from './shapes.js';

const ABOVE = /lantern$|chain$/, BESIDE = /wall_torch|ladder|_button$|lever|wall_banner|wall_sign|tripwire_hook|vine$/, BELOW = /torch$|carpet|_door$|_bed$|pressure_plate|rail$|campfire|flower|tulip|poppy|dandelion|daisy|orchid|allium|bluet|cornflower|sapling|grass$|fern$|banner$|_sign$|candle|cake|sugar_cane|cactus|wheat|carrots|potatoes|beetroots/, SOIL = /flower|tulip|poppy|dandelion|daisy|orchid|allium|bluet|cornflower|sapling|grass$|fern$/;

// what the world has instead of a planned block, and why it would not stay. `at(x, y, z)` gives a name or null for air
export function reason(w, at) {
    const { x, y, z } = w.pos, is = at(x, y, z), name = n => (n || 'air').replace(/_/g, ' '), under = at(x, y - 1, z), over = at(x, y + 1, z), sides = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([a, b]) => at(x + a, y, z + b));
    let why = '';
    if (!is || is === 'water') {
        if (BESIDE.test(w.block)) why = sides.some(Boolean) ? 'the block it hangs on is not behind it' : 'no wall beside it';
        else if (ABOVE.test(w.block)) why = !under && !over ? 'nothing above or below holds it' : '';
        else if (BELOW.test(w.block)) why = !under ? 'nothing under it' : SOIL.test(w.block) && !/grass_block|dirt|podzol|moss|mud|farmland/.test(under) ? `it does not grow on ${name(under)}` : '';
        else if (/sand$|gravel$|concrete_powder$/.test(w.block) && !under) why = 'it falls, nothing under it';
    }
    return `${name(w.block)} is ${name(is)}${why ? `: ${why}` : ''}`;
}

// { part id -> { text, cells } } of what differs, `same(name, w)` tells what counts as right
export function faults(want, at, same) {
    const by = new Map();
    for (const w of want) {
        if (w.owner === 'ground' || same(at(w.pos.x, w.pos.y, w.pos.z), w)) continue;
        if (!by.has(w.owner)) by.set(w.owner, []);
        by.get(w.owner).push({ w, why: reason(w, at) });
    }
    return by;
}

const SYSTEM = `You are a master Minecraft builder who walks around a place that a crew has just finished and gives it the last touch. You get photographs of how it really stands in the land, the parts it is made of with the list of shapes each was built from, and what the game refused to keep.

${WORDS}

Judge what stands, not the plan:
- Does a stranger see at once what it is meant to be?
- Holes, floating pieces, a roof that does not close, a side that was left blank, an entrance that is missing, blocked or leads into a wall or a hillside.
- Large flat walls without depth, no light, a dull outline.
- Does it belong to the land around it, or does it look put down on it?
- Blocks the game refused: give them what they need to stay, or use something else there.
Then repair it with a few more shapes. They are added at the end of the list of one part and drawn over it, in the coordinates of that part: read positions off its list, never guess them from a photograph. A blocked or ugly thing is cut away with BLOCK air. Small and exact: at most 40 lines for a part, and no more parts than need it. Trees and plants of the land are not yours. If it is good as it is, change nothing: a repair that makes it worse is far worse than none.

Answer in exactly this form:
VERDICT one sentence, what this is and how it looks
SCORE 1 to 10, honest, 10 is rare
then for every part you repair:
PART its number
WHY a few words
\`\`\`
shapes
\`\`\``;

export function read(answer) {
    const out = { verdict: answer.match(/VERDICT:?\s*(.+)/)?.[1]?.trim().slice(0, 240) || '', score: +(answer.match(/SCORE:?\s*(\d+)/)?.[1] || 0) || null, fixes: [] };
    for (const m of answer.matchAll(/^PART:?\s*#?(\d+)[^\n]*\n+(?:WHY:?\s*([^\n]*)\n+)?```[a-z]*\n([\s\S]*?)```/gmi)) out.fixes.push({ part: +m[1], why: (m[2] || '').trim().slice(0, 160), lines: m[3].trim().split('\n').slice(0, 60).join('\n') });
    return out;
}

// `test(fix)` says why a repair cannot be used, or null; such a one comes back once, corrected.
// parts = [{ n, name, what, at, size, text, faults: [string] }]; pictures = png as base64
export async function review({ name, style, parts, pictures, views, hands = '', test = () => null, model = 'claude-sonnet-5-5', log = () => {} }) {
    const mind = new LiveClaude({ model, system: SYSTEM, role: 'draw' });
    try {
        const answer = await mind.ask(`The place: ${name}.${style ? ` Style: ${style}` : ''}\nPhotographs: ${views.join('; ')}.${hands ? `\n${hands}` : ''}\n\n${parts.map(p => `PART ${p.n}: ${p.name}, ${p.size.join(' x ')} (width, height, depth), its x 0 z 0 is at ${p.at.join(' ')} of the place. It should be: ${p.what}${p.faults.length ? `\nRefused by the game:\n- ${p.faults.join('\n- ')}` : ''}\nIts shapes:\n${p.text}`).join('\n\n')}`, pictures);
        const r = read(answer), bad = r.fixes.map(f => [f, test(f)]).filter(([, why]) => why);
        if (bad.length) {
            const again = read(await mind.ask(`These repairs cannot be used as they are:\n${bad.map(([f, why]) => `- PART ${f.part}: ${why}`).join('\n')}\nSend only these parts again, the whole repair of each, corrected, in the same form. Leave out what does not fit.`));
            r.fixes = r.fixes.filter(f => !bad.some(([b]) => b === f)).concat(again.fixes.filter(f => bad.some(([b]) => b.part === f.part)));
        }
        return { ...r, cost: mind.cost, tokens: mind.tokens };
    } catch (err) { log(`the last look failed: ${err.message}`); return null; } finally { mind.close(); }
}
