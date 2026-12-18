// A whole city quarter from one wish: a planner with taste gives every building its own idea, shape, colors and job, and
// the code sees to what a language model gets wrong: where everything stands on the real land, that the machines have room
// inside their buildings, and how the roads run. The result is a plan for tools/project.mjs.
import { LiveClaude } from '../../models/claude_live.js';
import { MACHINES, machineOf, named } from './machines/index.js';

const SYSTEM = `You are the city planner of a Minecraft world, with the eye of a film set designer. You plan ONE quarter of a city on wild, natural land. Sculptors who know nothing but your words then shape each building block by block, freely, with curves, slopes and any material. What makes or breaks the quarter is your imagination: people must remember every single building.

The old quarters failed because every house was the same box in the same colors. So:
- Six to eight buildings. Each has its own silhouette, its own palette of three to five blocks, its own era or architect, and one bold idea somebody would walk over for. Before you answer, compare every pair: if two could be mistaken for each other from far away, replace one.
- Mix: something very tall, something wide and low, something round or grown, something that looks like a machine or a creature or an instrument, something cozy and crowded, and one row of small houses wall to wall, each of them different. Never a plain box, never the same roof twice.
- Every building has a purpose, and you can see inside what happens there: name the rooms, what stands in them, who works there. At least two buildings hold homes with beds (real beds, a door, a light, stairs that can be walked all the way); together at least twenty beds.
- Two to four buildings hold a machine that really works, see below. The building must be about that machine.
- It is built INTO the land, the way good builders do it: hills, dips, shores and trees stay as they are, nothing is leveled but the footprint of each building. Where each building stands is found later on the real land, every one at its own height; a main road then curves through the quarter and footpaths branch off to every door. So never speak of coordinates, squares, neighbors or a flat ground. A building may say where it would like to be: "want":"hill", "shore" or "flat". Let silhouettes use the land: terraces, cellars that open downhill, stilts and jetties at the shore, lookouts.
- Between the buildings lie five to eight small scenes along the paths: a market stall row, a well with a story, a picnic, a broken cart, a shrine, a tiny garden, a boat pulled ashore. They tell what people here do, with jokes and secrets. Each is a small thing of its own, at most 13 x 9 x 13, with natural ground around it: no floor plate, no platform, no fence around it all.
- The whole quarter has one sentence that explains why it exists. Let the wish decide the mood; a futuristic quarter is not white and teal, it is inventive.

Machines: give a building "machine":{"kind":"...","options":{}}. The code puts it into the middle of the building and leaves an entrance to the south, so such a building has its front to the south and must be at least as big as said here (width x height x depth):
MACHINE_LIST

"size" is [width (east-west), height, depth (north-south)]. Width and depth 12 to 46, height 10 to 100; on wild land slender and tall fits better than wide, at most two buildings may be wider than 34.
Answer with one JSON object and nothing else:
{"name":"...","why":"one sentence","style":"what holds the quarter together, for all sculptors, one or two sentences","road":["three to five full blocks for the main road, the last one is its curb"],"paths":["three to five full blocks for the footpaths, rougher"],"buildings":[{"name":"...","what":"five to eight sentences for the sculptor: silhouette first, then materials by block name, then details, then the inside room by room","size":[w,h,d],"want":"hill, shore or flat","front":"north, south, east or west","machine":{"kind":"...","options":{}}}],"scenes":[{"name":"...","what":"two to four sentences with block names","size":[w,h,d]}]}
"machine" only where it belongs.`;

const ROOM = [4, 6, 4, 8]; // what a building needs around its machine: west and east, above, north, south
const rect = p => [p.at[0], p.at[1], p.at[0] + p.size[0] - 1, p.at[1] + p.size[2] - 1], meet = (a, b, gap = 0) => a[0] <= b[2] + gap && b[0] <= a[2] + gap && a[1] <= b[3] + gap && b[1] <= a[3] + gap, say = r => `x ${r[0]} to ${r[2]}, z ${r[1]} to ${r[3]}`;
const THINGS = { storage: 'sorts whatever is thrown in, every kind into its own chest (options {"kinds":[up to 30 item names that fit the place],"perRow":8})', smelter: 'furnaces fed from chests (options {"type":"furnace", "blast_furnace" or "smoker"})', farm: 'a field that is harvested at the push of a button (options {"crop":"wheat","carrots","potatoes" or "beetroots"})', arcade: 'a games hall with three games that can be won and lost: whack, lights out, simon', elevator: 'a lift with a button for every floor, for a tower with real storeys (options {"floors":2 to 8,"storey":4 to 12 blocks from floor to floor})', lightshow: 'a wall of lamps that plays moving pictures at night, seen from the south; for the front of a theater or a square (options {"width":16,"height":8})' };
const needs = m => [m.size[0] + 2 * ROOM[0], m.size[1] + ROOM[1], m.size[2] + ROOM[2] + ROOM[3]], list = () => Object.keys(MACHINES).map(k => { const m = machineOf({ machine: k, options: k === 'storage' ? { kinds: Array(20).fill(0).map((_, i) => ['stone', 'dirt', 'sand', 'glass', 'coal', 'diamond', 'emerald', 'redstone', 'quartz', 'wheat', 'carrot', 'bone', 'string', 'leather', 'sugar', 'arrow', 'apple', 'gravel', 'andesite', 'diorite'][i]), perRow: 8 } : {} }); return `- "${k}": at least ${needs(m).join(' x ')}; ${THINGS[k] || m.use}`; }).join('\n');

// what is wrong with a plan, in words the planner can act on; also rounds and fits in the machines
export function check(plan, cave = null) {
    const bad = [], all = Array.isArray(plan?.buildings) ? plan.buildings : [];
    if (!plan?.name) bad.push('"name" is missing');
    if (all.length < 5 || all.length > 10) bad.push(`there are ${all.length} buildings, plan six to eight`);
    for (const b of all) {
        if (!b.name || !b.what || !Array.isArray(b.size) || b.size.length !== 3 || !b.size.every(Number.isFinite)) { bad.push(`${b.name || 'a building'}: name, what and size [w,h,d] are needed`); continue; }
        b.size = b.size.map(Math.round);
        if (cave && (Math.max(b.size[0], b.size[2]) > 30 || b.size[1] > cave.high)) bad.push(`${b.name} is ${b.size.join(' x ')}, in the cave a building is at most 30 x ${cave.high} x 30`);
        if (Math.max(b.size[0], b.size[2]) > 60 || b.size[1] > 110) bad.push(`${b.name} is too large`);
        b.held = null;
        if (b.machine?.kind) {
            const m = machineOf({ machine: b.machine.kind, options: b.machine.options });
            if (!m) bad.push(`${b.name}: there is no machine ${b.machine.kind}`);
            else { const n = needs(m); if (n.some((v, i) => b.size[i] < v)) bad.push(`${b.name} is ${b.size.join(' x ')}, its machine needs a building of at least ${n.join(' x ')}`); b.held = m; b.front = 'south'; }
        }
    }
    if (all.filter(b => b.size?.[0] > 34 || b.size?.[2] > 34).length > 3) bad.push('more than three buildings are wider than 34, such land is hard to find: make some slender');
    plan.scenes = (Array.isArray(plan.scenes) ? plan.scenes : []).filter(q => q?.name && q.what && Array.isArray(q.size) && q.size.length === 3 && q.size.every(Number.isFinite)).slice(0, 8).map(q => ({ ...q, size: [Math.max(4, Math.min(13, Math.round(q.size[0]))), Math.max(4, Math.min(12, Math.round(q.size[1]))), Math.max(4, Math.min(13, Math.round(q.size[2])))] }));
    if (plan.scenes.length < 3) bad.push('plan at least five small scenes, each with name, what and size');
    return bad;
}

// a checked plan -> spec.json of tools/project.mjs
export function specOf(plan) {
    const parts = [];
    for (const b of plan.buildings) {
        let what = b.what;
        const m = b.held, sunk = []; b.at = [0, 0];
        if (m) {
            const [w, h, d] = m.size, x = Math.floor((b.size[0] - w) / 2), z = ROOM[2];
            what += ` A machine that really works is put inside later, in a hall of its own: keep the box x ${x} to ${x + w - 1}, y 0 to ${h - 1}, z ${z} to ${z + d - 1} completely empty, no floor, no furniture, no pillar in it. Its door is in the middle of its south side at z ${z + d - 1}: leave a wide open way from the entrance of the building to it.${b.machine.kind === 'elevator' ? ` It is a lift: the building has ${m.size[1] / (+b.machine.options?.storey || 6)} storeys, a floor at every ${+b.machine.options?.storey || 6} blocks of height, each one a room of its own with a walkway to the lift door on the south side of that box.` : ''}${b.machine.kind === 'lightshow' ? ' It is a wall of lamps that has to be seen from outside: leave the whole south side in front of it open.' : ''}`;
            sunk.push({ name: `${b.name}: ${m.name}`, what: m.use, machine: b.machine.kind, options: named({ machine: b.machine.kind, options: b.machine.options || {} }).options, size: m.size, at: [b.at[0] + x, b.at[1] + z] });
        }
        parts.push({ name: String(b.name), what, size: b.size, at: b.at, front: String(b.front || 'south'), star: true }, ...sunk);
    }
    for (const q of plan.scenes) parts.push({ name: String(q.name), what: `${q.what} It stands on natural ground beside a path: no floor plate and no platform under it, only its own things; leave the rest of the box empty.`, size: q.size, at: [0, 0], front: 'south' });
    for (const p of parts) { const b = plan.buildings.find(q => q.name === p.name); if (/hill|shore/.test(b?.want || '')) p.want = b.want.match(/hill|shore/)[0]; if (b) p.what += ' The ground outside is natural land that the code shapes: draw no yard, lawn or street around it, and let a stone base of one or two blocks meet the earth.'; }
    const blocks = l => (Array.isArray(l) ? l : []).map(b => String(b).replace('minecraft:', '')).slice(0, 6);
    // a machine is found again by its house: every house gets its own piece of the sheet until the land is known
    let x = 0; for (const b of plan.buildings) { const own = parts.filter(p => p.name === String(b.name) || p.name.startsWith(`${b.name}: `)); for (const p of own) p.at = [p.at[0] + x, p.at[1]]; x += b.size[0] + 4; } for (const p of parts.filter(p => plan.scenes.some(q => q.name === p.name))) { p.at = [x, 0]; x += p.size[0] + 4; }
    return { name: String(plan.name), why: plan.why, style: `${plan.style || ''} Every building has its own character, colors and shape, nothing looks like its neighbor. No plain boxes.`, road: blocks(plan.road), paths: blocks(plan.paths), helpers: 30, ground: 'own', parts };
}

// wish -> spec, or null. `known` = what stands already, so that nothing comes twice
export async function planQuarter(wish, { known = [], beside = '', cave = null, log = () => {} } = {}) {
    const mind = new LiveClaude({ model: 'claude-sonnet-5-5', system: SYSTEM.replace('MACHINE_LIST', list()), role: 'draw' });
    try {
        let ask = `The wish of the player: ${wish || 'a lively quarter full of surprises'}${beside ? `\nIt belongs to ${beside} and lies next to it.` : ''}${cave ? `\nThis quarter lies UNDERGROUND, in a huge natural cave: rock all around, dripstone and glowing vines above, a lake with a waterfall, and people look down on it from a balcony high in the wall. Six or seven buildings, each at most 30 wide, ${cave.high} high and 30 deep, most of them smaller; a machine only where its building still fits that. Let them belong to the rock: carved out, hanging, stacked on ledges, lit from inside, with light everywhere because there is no sun. No farms. Ignore what was said about shores and hills.` : ''}${known.length ? `\nThese stand in this world already, come up with something else: ${known.join(', ')}` : ''}`;
        for (let n = 0; n < 5; n++) {
            const raw = await mind.ask(ask);
            let plan = null;
            try { plan = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)); } catch (err) { ask = `That is not valid JSON (${err.message}). Send the whole object again.`; continue; }
            const bad = check(plan, cave);
            log(`plan ${n}: ${plan.name}, ${plan.buildings?.length} buildings${bad.length ? `, to fix: ${bad.join('; ')}` : ''}`);
            if (!bad.length) return { ...specOf(plan), cost: mind.cost };
            ask = `Almost. To fix:\n- ${bad.join('\n- ')}\nKeep the ideas, and send the whole object again.`;
        }
    } catch (err) { log(`no plan: ${err.message}`); } finally { mind.close(); }
    return null;
}
