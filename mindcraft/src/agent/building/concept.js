// What a town is: a name, materials that suit the land, and for every plot a building of its own.
// The model invents all of it. Nothing is ever copied: a plot whose drawing fails stays a garden.
import { designBuilding, fixName } from './design.js';

const FAMILIES = [
    [/snow|frozen|ice|grove|jagged/, { land: 'snowy', road: ['packed_ice', 'gravel', 'snow_block'], road2: ['cobblestone', 'andesite', 'gravel', 'stone'], wood: 'spruce', stone: 'stone_bricks', wall: ['stone_bricks', 'cobbled_deepslate', 'andesite', 'stone'], roof: 'dark_prismarine', bush: 'spruce_leaves', suits: 'spruce, dark_oak, stone_bricks, cobbled_deepslate, deepslate_bricks, deepslate_tiles, andesite, white_terracotta, light_gray_concrete, blue and cyan accents; steep roofs' }],
    [/taiga|pine/, { land: 'cool conifer forest', road2: ['cobblestone', 'mossy_cobblestone', 'gravel', 'andesite'], wood: 'spruce', stone: 'cobblestone', wall: ['cobblestone', 'stone_bricks', 'mossy_cobblestone', 'mossy_stone_bricks'], roof: 'deepslate_tiles', bush: 'spruce_leaves', suits: 'spruce, dark_oak, stripped_spruce_log, cobblestone, mossy_cobblestone, stone_bricks, deepslate_tiles, white_terracotta, mud_bricks, bricks; steep wooden roofs' }],
    [/desert|beach/, { land: 'sandy', road2: ['smooth_sandstone', 'sandstone', 'cut_sandstone', 'smooth_sandstone'], wood: 'acacia', stone: 'sandstone', wall: ['sandstone', 'cut_sandstone', 'smooth_sandstone', 'sandstone'], roof: 'orange_terracotta', bush: null, suits: 'sandstone, smooth_sandstone, cut_sandstone, red_sandstone, white_terracotta, yellow_terracotta, orange_terracotta, terracotta, mud_bricks, acacia, jungle, dark_prismarine domes, blue and cyan accents; flat roofs, domes and battlements' }],
    [/badlands/, { land: 'red rock', road2: ['red_sandstone', 'smooth_red_sandstone', 'terracotta', 'cut_red_sandstone'], wood: 'dark_oak', stone: 'red_sandstone', wall: ['red_sandstone', 'cut_red_sandstone', 'smooth_red_sandstone', 'red_sandstone'], roof: 'brown_terracotta', bush: null, suits: 'red_sandstone, terracotta, orange_terracotta, brown_terracotta, mud_bricks, packed_mud, bricks, dark_oak, acacia, yellow_terracotta; low and flat roofs, some gables' }],
    [/savanna/, { land: 'dry grassland', road2: ['packed_mud', 'coarse_dirt', 'mud_bricks', 'gravel'], wood: 'acacia', stone: 'mud_bricks', wall: ['mud_bricks', 'packed_mud', 'terracotta', 'mud_bricks'], roof: 'acacia_planks', bush: 'acacia_leaves', suits: 'acacia, mud_bricks, packed_mud, terracotta, orange_terracotta, yellow_terracotta, smooth_sandstone, dark_oak, hay_block, cobblestone; wide low roofs' }],
    [/jungle|bamboo|mangrove|swamp/, { land: 'wet and overgrown', road2: ['mossy_cobblestone', 'cobblestone', 'moss_block', 'mossy_stone_bricks'], wood: 'jungle', stone: 'mossy_stone_bricks', wall: ['mossy_stone_bricks', 'stone_bricks', 'mossy_cobblestone', 'cracked_stone_bricks'], roof: 'dark_oak_planks', bush: 'jungle_leaves', suits: 'jungle, mangrove, bamboo_planks, dark_oak, mossy_stone_bricks, mossy_cobblestone, mud_bricks, stone_bricks, green_terracotta, oxidized_copper; houses on stone or log footings' }],
    [/cherry/, { land: 'cherry grove', road2: ['stone_bricks', 'andesite', 'cobblestone', 'polished_andesite'], wood: 'cherry', stone: 'stone_bricks', wall: ['stone_bricks', 'polished_andesite', 'calcite', 'stone_bricks'], roof: 'dark_oak_planks', bush: 'cherry_leaves', suits: 'cherry, dark_oak, spruce, calcite, white_concrete, stone_bricks, polished_andesite, deepslate_tiles, pink_terracotta; hip roofs with a wide overhang' }],
    [/dark_forest|pale/, { land: 'deep dark forest', road2: ['cobblestone', 'cobbled_deepslate', 'mossy_cobblestone', 'gravel'], wood: 'dark_oak', stone: 'cobbled_deepslate', wall: ['deepslate_bricks', 'cobbled_deepslate', 'stone_bricks', 'cracked_deepslate_bricks'], roof: 'dark_prismarine', bush: 'dark_oak_leaves', suits: 'dark_oak, spruce, cobbled_deepslate, deepslate_bricks, stone_bricks, mossy_stone_bricks, white_terracotta, brown_terracotta, red_nether_bricks, bricks; steep roofs and towers' }],
    [/./, { land: 'green countryside', road2: ['cobblestone', 'gravel', 'andesite', 'stone'], wood: 'oak', stone: 'cobblestone', wall: ['stone_bricks', 'cobblestone', 'mossy_stone_bricks', 'andesite'], roof: 'deepslate_tiles', bush: 'oak_leaves', suits: 'oak, spruce, dark_oak, birch, cobblestone, stone_bricks, andesite, bricks, mud_bricks, white_terracotta, calcite, white_concrete, deepslate_tiles, dark_prismarine, oxidized_cut_copper; timber framed walls with light panels, steep roofs' }],
];
const LOCAL = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'pale_oak'];

// what somebody asked for beats what the land suggests
const THEMES = [[/futur|modern|quartz|sci.?fi|space|neon|cyber/i, {
    theme: 'futuristic', open: true, roofs: ['flat', 'dome', 'spire'], suits: 'smooth_quartz, quartz_block, quartz_bricks, quartz_pillar, white_concrete, light_gray_concrete, light_blue_stained_glass, blue_stained_glass, gold_block, sea_lantern, polished_diorite, prismarine_bricks; clean lines, much glass, flat, dome or spire roofs, stairs of smooth_quartz, quartz, polished_diorite or prismarine_brick', wood: 'birch',
    road: ['smooth_stone', 'polished_andesite', 'smooth_stone', 'light_gray_concrete'], lane: ['smooth_stone', 'polished_andesite'], path: ['smooth_stone', 'polished_andesite'], square: ['smooth_quartz', 'polished_diorite', 'smooth_quartz', 'polished_andesite'], squareTrim: 'quartz_bricks',
    post: 'diorite_wall', lamp: 'sea_lantern', lampFoot: 'quartz_pillar', fence: 'birch_fence', gate: 'birch_fence_gate', rail: 'birch_fence', foundation: 'quartz_bricks', bridge: 'smooth_stone', bridgeEdge: 'quartz_bricks', wall: ['quartz_bricks', 'smooth_quartz', 'quartz_block', 'quartz_bricks'],
    towerRoof: 'light_blue_stained_glass', stepSlab: 'smooth_stone_slab', step: 'quartz_stairs', fountain: 'quartz_block', fountainPost: 'diorite_wall',
}]];
export function paletteFor(map, wish = '') {
    const base = localPalette(map), theme = THEMES.find(([re]) => re.test(wish))?.[1];
    return theme ? { ...base, ...theme } : base;
}
function localPalette(map) {
    const biome = Object.entries(map.biomes).filter(([b]) => !/river|ocean/.test(b)).sort((a, b) => b[1] - a[1])[0]?.[0] || 'plains';
    const f = FAMILIES.find(([re]) => re.test(biome))[1], local = Object.entries(map.woods).filter(([w]) => LOCAL.includes(w)).sort((a, b) => b[1] - a[1])[0];
    const wood = f.wood !== 'oak' ? f.wood : local && local[1] > 40 && local[0] !== 'birch' ? local[0] : 'oak', dark = wood === 'dark_oak' ? 'spruce' : 'dark_oak', s = f.stone.replace(/bricks$/, 'brick').replace(/^sandstone$/, 'sandstone');
    const tree = local?.[0] || (f.bush ? wood : null), slabby = f.road2[0].replace(/bricks$/, 'brick');
    return {
        biome, land: f.land, suits: f.suits, wood, road: f.road2, lane: /sand|mud|rock/.test(f.land) ? f.road2 : ['dirt_path', 'dirt_path', 'gravel', 'coarse_dirt'], path: /sandy|red rock/.test(f.land) ? f.road2 : ['dirt_path', 'gravel', 'dirt_path', f.road2[0]],
        square: [f.road2[0], f.road2[2], f.road2[1], f.road2[3]], squareTrim: f.wall[0], post: `${dark}_fence`, lampFoot: `${s}_wall`, fence: `${wood}_fence`, gate: `${wood}_fence_gate`, rail: `${dark}_fence`,
        foundation: f.stone, bridge: `${wood}_planks`, bridgeEdge: f.wall[0], wall: f.wall, towerRoof: f.roof, stepSlab: `${/gravel|mud$/.test(slabby) ? s : slabby}_slab`, step: `${s}_stairs`,
        fountain: f.wall[0], fountainPost: `${f.wall[0].replace(/bricks$/, 'brick')}_wall`, leaves: tree ? `${tree}_leaves` : null, log: tree ? `${tree}_log` : null, bush: f.bush ? `${tree || wood}_leaves` : null,
    };
}

// Several model seats used at once: every seat takes the next question as soon as it is free.
export class Architects {
    constructor(seats, { log = () => {} } = {}) { this.seats = seats.map(s => ({ ...s, busy: 0, calls: 0, tokens: 0, fails: 0, ms: 0 })); this.queue = []; this.running = new Set(); this.log = log; }
    // a correction goes before new work, so finished drawings reach the builders early
    ask(system, turns, { max = 12000, think = 2500, eyes = false } = {}) { return new Promise((ok, no) => { this.queue[turns.length > 1 ? 'unshift' : 'push']({ system, turns, max, think, eyes, ok, no, tries: 0 }); this.next(); }); }
    next() {
        // the quickest free seat first: one of them may be busy with somebody else's work
        const pace = s => (s.ms ? s.tokens / s.ms : 1), free = s => s.busy < (s.lanes || 1) && !(s.rest > Date.now());
        for (const s of [...this.seats].sort((a, b) => a.busy - b.busy || pace(b) - pace(a))) {
            while (free(s) && this.queue.length) this.run(s, this.queue.shift());
            // nothing waits: ask here too what a slower seat has been at for a while, the first answer counts
            while (!this.queue.length && free(s)) {
                const late = [...this.running].filter(j => !j.twice && Date.now() - j.t > 15000 && pace(s) >= pace(j.on)).sort((a, b) => a.t - b.t)[0];
                if (!late) break;
                late.twice = true;
                this.run(s, late);
            }
        }
        if ((this.queue.length || this.running.size) && !this.timer) this.timer = setTimeout(() => { this.timer = null; this.next(); }, 5000);
    }
    // Haiku through the logged-in Claude program: no graphics card needed, and as many at once as there are lanes
    async claude(s, job, t) {
        if (job.eyes) { // questions with pictures go through the program that takes them
            const { LiveClaude } = await import('../../models/claude_live.js'), see = new LiveClaude({ model: s.model, system: job.system, role: 'draw' }), parts = job.turns.flatMap(m => [].concat(typeof m.content === 'string' ? { type: 'text', text: m.content } : m.content));
            try {
                const text = await see.ask(parts.filter(p => p.type === 'text').map(p => p.text).join('\n\n'), parts.filter(p => p.type === 'image_url').map(p => p.image_url.url.split(',')[1]));
                if (!text) throw new Error('empty answer');
                s.calls++; s.tokens += see.tokens; s.ms += Date.now() - t; s.fails = 0;
                return text;
            } finally { see.close(); }
        }
        this.cli ||= new (await import('../../models/claude_cli.js')).ClaudeCLI(s.model, 'draw');
        this.cli.patience = 240000; // a landmark takes longer than a move in the game
        const talk = job.turns.length === 1 ? job.turns[0].content : job.turns.map(m => `<${m.role}>\n${m.content}\n</${m.role}>`).join('\n') + '\n\nWrite only your next answer, without tags.';
        const r = await this.cli.run(job.system, talk);
        if (!r.result) throw new Error('empty answer');
        s.calls++; s.tokens += r.usage?.output_tokens || 0; s.ms += Date.now() - t; s.fails = 0;
        return r.result;
    }
    async run(s, job) {
        s.busy++;
        const t = Date.now();
        if (!this.running.has(job)) { this.running.add(job); job.t = t; job.on = s; }
        job.asked = (job.asked || 0) + 1;
        try {
            if (s.claude) { job.ok(await this.claude(s, job, t)); this.running.delete(job); s.busy--; this.next(); return; }
            const r = await fetch(`${s.url}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(600000),
                body: JSON.stringify({ model: s.model, max_tokens: job.max, reasoning_budget_tokens: job.think, messages: [{ role: 'system', content: job.system }, ...job.turns] }) });
            const j = await r.json(), text = j.choices?.[0]?.message?.content;
            if (!text) throw new Error(j.error?.message || `empty answer (${j.choices?.[0]?.finish_reason})`);
            s.calls++; s.tokens += j.usage?.completion_tokens || 0; s.ms += Date.now() - t; s.fails = 0;
            job.ok(text.replace(/[\s\S]*<\/think>/, ''));
            this.running.delete(job);
        } catch (err) {
            this.log(`${s.name}: ${err.message}`);
            if (++s.fails >= 2) s.rest = Date.now() + 60000; // a seat that is down gets a minute, the others carry on
            if (--job.asked <= 0 && this.running.delete(job)) { job.twice = false; job.asked = 0; if (++job.tries < 5) this.queue.unshift(job); else job.no(err); }
        }
        s.busy--;
        this.next();
    }
}

const PLACES = p => (p.square ? 'on the main square' : p.far < 35 ? 'near the centre' : p.far < 65 ? 'in a side street' : 'at the edge of town');

// The model decides what stands where. -> { name, style, palettes: [text], buildings: Map(plot id -> { name, what, palette, roof }) }
export async function imagine(architects, { kind, palette, town, map, isBlock, wish = '', known = null, log = () => {} }) {
    const wet = map.water.reduce((s, v) => s + v, 0) / map.water.length, ys = town.plots.map(p => p.y), hilly = Math.max(...ys) - Math.min(...ys);
    const land = `The land is ${palette.land} (${palette.biome.replace(/_/g, ' ')})${hilly > 6 ? `, on a slope with ${hilly} blocks between the lowest and highest plot` : ', mostly level'}${wet > 0.05 ? ', beside water' : ''}.`;
    const system = `You plan towns in Minecraft. You decide what stands on every plot, so that the place feels ${palette.theme ? `like one ${palette.theme} city with one clear style` : 'like it grew over many years'} and every building has its own purpose, owner and shape. No two buildings are alike. You answer in exactly the lines asked for and nothing else.`;
    const first = known ? `NAME: ${known.name}\nSTYLE: ${known.style}\n${known.palettes.map((p, i) => `SET ${i + 1}: ${p}`).join('\n')}` : await architects.ask(system, [{ role: 'user', content: `${land}\nWe are building a ${kind === 'city' ? `large, rich late-game city${palette.open ? '' : ' with a town wall'}, where rare blocks are no problem` : kind}.${wish ? ` The owner asked for: ${wish}` : ''}\nMaterials that fit in here: ${palette.suits}.\n\nGive:\nNAME: the name of the place\nSTYLE: one sentence on its character and how its buildings look\nthen ${kind === 'city' ? 7 : 4} lines, each a set of materials that belongs to that one style but differs clearly from the other sets in wall and roof:\nSET <number>: frame=<${palette.theme ? "pillar or smooth full block, no wood" : "log block"}>, walls=<full block>, second wall=<full block>, base=<stone block>, roof=<stairs block>, accent=<block>` }], { think: 1500 });
    const name = first.match(/NAME:\s*(.+)/i)?.[1].trim() || 'Newtown', style = first.match(/STYLE:\s*(.+)/i)?.[1].trim() || '';
    const palettes = [...first.matchAll(/SET\s*\d+\s*:\s*(.+)/gi)].map(m => m[1].trim().replace(/=\s*([a-z_ ]+)/gi, (_, b) => `=${fixName(b.trim().toLowerCase().replace(/ /g, '_'), isBlock)}`));
    log(`${name}: ${style}\n${palettes.map((p, i) => `  set ${i + 1}: ${p}`).join('\n')}`);
    const buildings = new Map(), names = (known?.names || []).slice(-60);
    const todo = [...town.plots];
    while (todo.length) {
        const part = todo.splice(0, 18), want = `${name}: ${style}\n${land}\nMaterial sets:\n${palettes.map((p, i) => `${i + 1}: ${p}`).join('\n')}\n${names.length ? `\nAlready in town: ${names.join(', ')}\n` : ''}\nPlots to fill, with the largest size and the number of storeys:\n${part.map(p => `${p.id}: ${p.kind}, ${p.w - 2} wide and ${p.d - 2} deep, ${p.floors} ${p.floors === 1 ? 'storey' : 'storeys'}, ${PLACES(p)}`).join('\n')}\n\nFor every plot one line:\n<plot number> | <name of the building> | <what it is for, its outline and one striking feature, in one sentence> | <set number> | <roof: ${palette.roofs ? palette.roofs.join(' or ') : 'gable, hip, flat, battlement, spire or dome'}> | <rooms and main furniture>\nMost are homes, each with a trade or a character behind it; the landmark plots carry the great public buildings. Vary outline, roof and set between neighbours.${known && wish ? `\nThis is a new district of the city. The owner said: "${wish.slice(0, 300)}". If that names a building, put it on the largest plot listed here.` : ''}`;
        const text = await architects.ask(system, [{ role: 'user', content: want }], { think: 2000 });
        for (const line of text.split('\n')) {
            const f = line.split('|').map(t => t.trim()), id = Number(f[0]?.match(/\d+/)?.[0]);
            if (f.length < 5 || !part.some(p => p.id === id) || buildings.has(id)) continue;
            buildings.set(id, { name: f[1], what: f[2], palette: palettes[(Number(f[3].match(/\d+/)?.[0]) || 1) - 1] || palettes[id % palettes.length] || '', roof: palette.roofs && !palette.roofs.some(r => f[4].toLowerCase().includes(r)) ? palette.roofs[id % palette.roofs.length] : f[4].toLowerCase(), rooms: f[5] || '' });
            names.push(f[1]);
        }
        const missed = part.filter(p => !buildings.has(p.id));
        if (missed.length && missed.length < part.length) todo.unshift(...missed); else if (missed.length) { log(`no idea for plots ${missed.map(p => p.id)}`); if ((missed[0].again = (missed[0].again || 0) + 1) < 3) todo.push(...missed); }
    }
    return { name, style, palettes, buildings };
}

// How much two drawings look alike, 0 to 1: same outline, same walls, same roof.
export function alike(a, b) {
    const grid = d => new Set(d.plans.flatMap((rows, i) => rows.flatMap((row, z) => [...row].map((ch, x) => (ch === '.' ? null : `${i},${x},${z},${ch === '_' ? '' : d.columns[ch]?.[0]?.block}`)))).filter(Boolean));
    const A = grid(a), B = grid(b);
    let same = 0;
    for (const k of A) if (B.has(k)) same++;
    return same / Math.max(A.size, B.size);
}

// One building for one plot, drawn by the model, checked, and different from all others so far.
export async function drawFor(architects, { plot, idea, concept, palette, refs = [], isBlock, others = () => [], from = null, log = () => {} }) {
    const w = plot.w - 2, d = plot.d - 2, grand = plot.kind === 'landmark';
    const brief = `${idea.name}, in ${concept.name}. ${idea.what}${idea.rooms ? ` Inside: ${idea.rooms}.` : ''}`;
    const extra = `It stands ${PLACES(plot)}. Materials for this one: ${idea.palette}.\nRoof: ${idea.roof}. ${plot.floors === 1 ? 'One storey.' : `${plot.floors} storeys${plot.floors > 3 ? ` (draw the equal ones once, as PLAN 2-${plot.floors - 1})` : ''}${grand ? ', and a part that rises higher is welcome' : ''}.`}\nAt most ${w} squares wide (west to east) and ${d} squares deep (north to south)${grand ? '; use most of that space' : ''}. The front door is on the south side, towards the street.${palette.theme ? ` It is a ${palette.theme} building: clean lines, tall bands of glass, no wood, no shutters, no flower boxes, no chimney.` : ''}`;
    const check = design => {
        const bad = [], width = design.plans[0][0].length, depth = design.plans[0].length;
        if (width > w || depth > d) bad.push(`It is ${width} wide and ${depth} deep, but the plot only has room for ${w} wide and ${d} deep.`);
        if (grand && width * depth < w * d * 0.45) bad.push(`This is a landmark, but it only uses ${width} by ${depth} of a plot of ${w} by ${d}.`);
        if (design.plans.length < Math.min(plot.floors, 2)) bad.push(`It should have ${plot.floors} storeys: add PLAN 2.`);
        const twin = others().find(o => o.plans[0].length === depth && alike(o, design) > 0.8);
        if (twin) bad.push(`It is nearly the same building as "${twin.title}". Give it another outline.`);
        return bad;
    };
    const ask = (system, turns) => architects.ask(system, turns, { think: grand ? 4000 : 2500, max: 16000 });
    return designBuilding({ ask, brief: brief, extra, refs, isBlock, check, room: [w, d], storeys: plot.floors, rich: true, tries: grand ? 7 : 5, from, log });
}
