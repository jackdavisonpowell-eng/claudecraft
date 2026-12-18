// Automated storage center: drop everything into the INPUT chests, every item kind lands in its own labelled chest.
// What has no filter, or does not stack, falls to the end of the line into two overflow chests. See use below.
//
// One sorter unit (4 blocks wide, one chest per item kind), side view, aisle on the left:
//   y=5  L  line hopper (the whole row is one hopper line, pushing along)
//   y=4  S  filter hopper: slot 0 = the item x41, slots 1-4 = unstackable blockers, so it only accepts that item.
//           It pulls the matching item out of L (it sits under L). A comparator behind it reads it.
//   y=3  D  drain hopper under S, LOCKED by a torch. S at 41 => signal 13. One extra item => signal 14,
//           the comparator (side input held at 14 by a redstone block + 2 dust) switches on, the torch goes out,
//           D unlocks, takes exactly one item from S, S is back to 41, the torch relights.
//   y=2  E  plain hopper under D: empties D into the chest even while D is locked (a locked hopper cannot push).
//   y=1  K  the chest, with a sign on it and an item frame next to it.
// Full chest: K full -> D full (5 slots) -> S full (64) -> S refuses the item -> it rides on to the overflow. No jam.
// Same for a stack of 16 (filter 10, trigger 11). Things that do not stack are skipped (they go to overflow).
//
// Cells that MUST stay as built (do not wall in or replace): every cell inside a unit at y=2..5 and the dust/comparator/torch behind it.
// The hopper line at y=5 must stay a free line. Do not put a powered block next to a line hopper (it would lock it).
// Do not open the filter hoppers (S) or drain hoppers (D) and take the blockers out.

const DEFAULT_ITEMS = [
    // stone
    'cobblestone', 'stone', 'cobbled_deepslate', 'andesite', 'diorite', 'granite', 'tuff', 'netherrack', 'obsidian', 'blackstone',
    // earth
    'dirt', 'sand', 'red_sand', 'gravel', 'clay_ball', 'glass', 'sandstone',
    // wood
    'oak_log', 'spruce_log', 'birch_log', 'jungle_log', 'acacia_log', 'dark_oak_log', 'oak_planks', 'spruce_planks', 'birch_planks', 'stick', 'charcoal',
    // ores
    'coal', 'raw_iron', 'raw_copper', 'raw_gold', 'iron_ingot', 'copper_ingot', 'gold_ingot', 'diamond', 'emerald', 'lapis_lazuli', 'quartz', 'amethyst_shard', 'netherite_scrap', 'iron_nugget', 'gold_nugget',
    // farm
    'wheat', 'wheat_seeds', 'carrot', 'potato', 'beetroot', 'sugar_cane', 'pumpkin', 'melon_slice', 'cactus', 'sweet_berries', 'bone_meal', 'apple', 'cocoa_beans', 'kelp', 'sugar',
    // mob drops
    'rotten_flesh', 'bone', 'string', 'spider_eye', 'gunpowder', 'slime_ball', 'feather', 'leather', 'blaze_rod', 'arrow', 'ink_sac', 'phantom_membrane', 'ghast_tear', 'magma_cream',
    // redstone
    'redstone', 'redstone_block', 'glowstone_dust', 'glowstone', 'hopper', 'repeater', 'comparator', 'observer', 'piston', 'sticky_piston', 'lever', 'dropper', 'dispenser',
];
const DEFAULT_GROUPS = [['STONE', 10], ['EARTH', 7], ['WOOD', 11], ['ORES', 15], ['FARM', 15], ['MOB DROPS', 14], ['REDSTONE', 13]];

const STACK16 = new Set(['ender_pearl', 'snowball', 'egg', 'honey_bottle', 'bucket', 'armor_stand', 'writable_book']);
function stackOf(id) {
    if (/_(sword|pickaxe|axe|shovel|hoe|helmet|chestplate|leggings|boots|bucket|boat|minecart|bed|horse_armor)$/.test(id) && id !== 'bucket') return 1;
    if (/^(bow|crossbow|trident|shield|elytra|potion|splash_potion|lingering_potion|fishing_rod|totem_of_undying|saddle|mace|flint_and_steel|shears|compass|clock|spyglass|brush|enchanted_book|written_book|cake|milk_bucket|water_bucket|lava_bucket)$/.test(id)) return 1;
    if (STACK16.has(id) || /_(sign|banner)$/.test(id)) return 16;
    return 64;
}
const baseline = stack => (stack === 16 ? 10 : 41); // count at which the hopper signal is exactly one below the trigger (see header)
const pretty = id => id.split('_').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
const lines = text => { // up to 3 sign lines of at most 15 chars
    const out = ['']; for (const w of text.split(' ')) { if ((out.at(-1) + ' ' + w).trim().length <= 15) out[out.length - 1] = (out.at(-1) + ' ' + w).trim(); else out.push(w); }
    return out.slice(0, 3);
};
const signData = (...ls) => { const l = [...ls, '', '', '', ''].slice(0, 4); return `{is_waxed:1b,front_text:{messages:[${l.map(t => `{text:${JSON.stringify(t)}}`).join(',')}]}}`; };
const mc = id => (id.includes(':') ? id : 'minecraft:' + id);
const OPP = { north: 'south', south: 'north', east: 'west', west: 'east' };

export function storage(options = {}) {
    const pal = { wall: 'minecraft:quartz_block', floor: 'minecraft:smooth_quartz', trim: 'minecraft:chiseled_quartz_block', glass: 'minecraft:glass', lamp: 'minecraft:sea_lantern', stairs: 'minecraft:quartz_stairs', slab: 'minecraft:quartz_slab', ...(options.palette || {}) };
    const given = options.items && options.items.length ? options.items : null;
    const all = (given || DEFAULT_ITEMS).map(i => i.replace(/^minecraft:/, ''));
    const groupAt = new Map();
    if (!given) { let i = 0; for (const [g, n] of DEFAULT_GROUPS) { groupAt.set(i, g); i += n; } } else groupAt.set(0, options.group || 'ITEMS');
    const units = [], skipped = []; // keep group start markers by index into units
    const unitGroup = new Map();
    all.forEach((id, i) => {
        if (groupAt.has(i)) unitGroup.set(units.length, groupAt.get(i));
        if (stackOf(id) === 1) skipped.push(id); else units.push({ id, stack: stackOf(id) });
    });
    if (!units.length) throw new Error('storage: no stackable items');
    const perRow = Math.max(1, options.perRow || 20), aisle = Math.max(3, options.aisleWidth || 5);
    const perRowU = Math.min(perRow, units.length), R = Math.ceil(units.length / perRowU);
    const xE = 4 + 4 * perRowU; // east connector column
    const EA = aisle + 2;
    const Zf = []; // face-plane z of each row s (south = +z), s = row number in chain order, 0 = nearest the entrance
    for (let s = 0; s < R; s++) Zf.push(s === 0 ? 0 : s % 2 === 1 ? Zf[s - 1] - 9 : Zf[s - 1] - aisle - 1);
    const faceSouth = s => s % 2 === 0;

    const grid = new Map();
    const put = (x, y, z, state, data, late = false) => grid.set(`${x},${y},${z}`, { x, y, z, state, data, late });
    const entities = [];
    const chests = [];
    const zNorth = Math.min(...Zf.map((z, s) => (faceSouth(s) ? z - 4 : z - aisle - 1))) - 0;
    const zSouth = Zf[0] + EA + 1;

    // shell
    for (let x = 0; x <= xE + 1; x++) for (let z = zNorth; z <= zSouth; z++) {
        put(x, 0, z, pal.floor);
        put(x, 9, z, x % 4 === 2 && (z - zNorth) % 4 === 2 ? pal.lamp : pal.wall);
    }
    for (let y = 1; y <= 8; y++) {
        for (let z = zNorth; z <= zSouth; z++) { put(0, y, z, pal.wall); put(xE + 1, y, z, pal.wall); }
        for (let x = 0; x <= xE + 1; x++) { put(x, y, zNorth, pal.wall); put(x, y, zSouth, pal.wall); }
    }
    const doorX = Math.floor(xE / 2);
    for (let x = doorX - 1; x <= doorX + 1; x++) for (let y = 1; y <= 3; y++) put(x, y, zSouth, 'minecraft:air');
    put(doorX, 4, zSouth, pal.trim); put(doorX - 1, 4, zSouth, pal.trim); put(doorX + 1, 4, zSouth, pal.trim);
    put(doorX, 5, zSouth, pal.wall);
    put(doorX, 5, zSouth - 1, 'minecraft:oak_wall_sign[facing=north]', signData('', 'STORAGE', 'CENTER', ''), true);

    // wall behind each row, door ends
    for (let s = 0; s < R; s++) {
        const z = Zf[s], sg = faceSouth(s) ? -1 : 1, F = faceSouth(s) ? 'south' : 'north';
        for (let y = 1; y <= 8; y++) {
            for (let x = 3; x <= xE; x++) put(x, y, z + sg * 4, pal.wall);
            for (let w = 1; w <= 3; w++) { put(3, y, z + sg * w, pal.wall); if (y <= 3) put(xE, y, z + sg * w, pal.wall); }
            if (y >= 6) for (let x = 4; x <= xE - 1; x++) put(x, y, z, pal.wall); // wall above the line (signs go on it)
        }
        void F;
    }

    // line hoppers
    const hop = (x, z, dir) => put(x, 5, z, `minecraft:hopper[facing=${dir}]`);
    for (let k = 0; k < R; k++) {
        const z = Zf[k], last = k === R - 1;
        if (k % 2 === 0) {
            for (let x = k === 0 ? 1 : 3; x <= xE - 1; x++) hop(x, z, 'east');
            if (!last) {
                const dir = Zf[k + 1] < z ? 'north' : 'south';
                for (let zz = z; zz !== Zf[k + 1]; zz += dir === 'north' ? -1 : 1) hop(xE, zz, dir);
                hop(xE, Zf[k + 1], 'west');
            }
        } else {
            for (let x = xE - 1; x >= 4; x--) hop(x, z, 'west');
            if (!last) {
                const dir = Zf[k + 1] < z ? 'north' : 'south';
                for (let zz = z; zz !== Zf[k + 1]; zz += dir === 'north' ? -1 : 1) hop(3, zz, dir);
                hop(3, Zf[k + 1], 'east');
            }
        }
    }

    // units
    const flowOf = s => (s % 2 === 0 ? 'east' : 'west');
    units.forEach((u, idx) => {
        const s = Math.floor(idx / perRowU), i = idx % perRowU;
        const slot = s % 2 === 0 ? i : perRowU - 1 - i; // west-flowing rows are filled from the east end
        const c = 4 + 4 * slot + 1, z0 = Zf[s], sg = faceSouth(s) ? -1 : 1, F = faceSouth(s) ? 'south' : 'north', B = OPP[F];
        const Z = w => z0 + sg * w; // w > 0 behind the face, w < 0 in the aisle
        const sp = u.stack, n = baseline(sp), id = mc(u.id);
        const name = pretty(u.id);
        const wall = (dx, y, w) => put(c + dx, y, Z(w), pal.wall);
        // face plane: K y=1, E y=2, D y=3, S y=4, line y=5
        for (const dx of [-1, 2]) for (const y of [1, 2, 3, 4]) wall(dx, y, 0);
        put(c - 1, 4, Z(0), pal.glass); put(c + 1, 4, Z(0), pal.glass);
        wall(1, 1, 0); wall(1, 2, 0);
        for (let y = 1; y <= 4; y++) wall(2, y, 0);
        put(c, 1, Z(0), `minecraft:chest[facing=${F},type=single]`);
        put(c, 2, Z(0), 'minecraft:hopper[facing=down]'); // E: takes what D holds (a locked hopper can still be emptied by the one below)
        put(c, 3, Z(0), 'minecraft:hopper[facing=down,enabled=false]'); // D
        put(c, 4, Z(0), `minecraft:hopper[facing=${B}]`, `{Items:[{Slot:0b,id:"${id}",count:${n}},{Slot:1b,id:"minecraft:wooden_shovel",count:1},{Slot:2b,id:"minecraft:wooden_shovel",count:1},{Slot:3b,id:"minecraft:wooden_shovel",count:1},{Slot:4b,id:"minecraft:wooden_shovel",count:1}]}`); // S
        // the lock: comparator C2 right beside D, pointing at it. Rear = a hopper holding one unstackable item (constant signal 3, it points at the wall so it never moves),
        // side = dust carrying C1's output. Compare mode: ON while the side is 0 (D locked), OFF when C1 is on (D free). No torch, no burnout.
        put(c + 2, 3, Z(0), `minecraft:hopper[facing=${B}]`, '{Items:[{Slot:0b,id:"minecraft:wooden_shovel",count:1}]}');
        put(c + 1, 3, Z(0), 'minecraft:comparator[facing=east,mode=compare,powered=true]', '{OutputSignal:1}', true);
        // logic behind
        put(c, 3, Z(1), pal.wall); // SP
        put(c, 4, Z(1), `minecraft:comparator[facing=${F},mode=compare,powered=false]`, undefined, true);
        put(c, 4, Z(2), pal.wall); // Y
        put(c + 1, 2, Z(1), pal.wall); // support of the dust Q
        put(c + 1, 3, Z(2), pal.wall);
        put(c - 1, 3, Z(1), pal.wall); put(c - 1, 3, Z(2), pal.wall);
        // dust: connections written out in world directions
        const dust = (dx, w, conns) => {
            const m = { north: 'none', south: 'none', east: 'none', west: 'none' };
            for (const [k, v] of Object.entries(conns)) m[k] = v;
            put(c + dx, 4, Z(w), `minecraft:redstone_wire[north=${m.north},south=${m.south},east=${m.east},west=${m.west},power=0]`, undefined, true);
        };
        const east = 'east';
        const dust3 = (dx, w, conns) => { const m = { north: 'none', south: 'none', east: 'none', west: 'none' }; for (const [k, v] of Object.entries(conns)) m[k] = v; put(c + dx, 3, Z(w), `minecraft:redstone_wire[north=${m.north},south=${m.south},east=${m.east},west=${m.west},power=0]`, undefined, true); };
        dust3(1, 1, { [B]: 'up', [F]: 'side' });              // Q: steps down from E2, feeds C2's side
        dust(1, 2, { [F]: 'side' });                           // E2 next to Y, steps down toward Q
        dust(-1, 1, { [B]: 'side', [east]: 'side' });          // W1: constant 14 into C's west side
        dust(-1, 2, { [F]: 'side', [B]: 'side' });             // W2: 15 from the redstone block
        put(c - 1, 4, Z(3), 'minecraft:redstone_block');
        // sign, frame, ports
        put(c, 1, Z(-1), `minecraft:oak_wall_sign[facing=${F}]`, signData(...lines(name)), true);
        entities.push({ x: c + 1, y: 1, z: Z(-1), summon: 'minecraft:item_frame', data: `{Facing:${F === 'south' ? 3 : 2}b,Fixed:1b,Invulnerable:1b,Item:{id:"${id}",count:1}}` });
        chests.push({ item: u.id, stack: sp, chest: [c, 1, Z(0)], filter: [c, 4, Z(0)], drain: [c, 3, Z(0)], base: n, row: s });
        // group header on the wall above the first unit of the group
        if (unitGroup.has(idx)) {
            put(c, 7, Z(-1), `minecraft:oak_wall_sign[facing=${F}]`, signData('', unitGroup.get(idx), `from ${name}`.slice(0, 15), ''), true);
            put(c - 1, 7, Z(-1), `minecraft:oak_wall_sign[facing=${F}]`, signData('', '>>>', '', ''), true);
        }
    });
    // chain-direction for hoppers inside the unit columns is set by the line pass above; wall blocks at (c, 5..7) are placed by the rows pass.

    // input chests (above the first three hoppers of the line) and overflow at the end of the line
    const inputs = [];
    for (let x = 1; x <= 3; x++) {
        put(x, 6, Zf[0], 'minecraft:chest[facing=south,type=single]', undefined, true); inputs.push([x, 6, Zf[0]]);
    }
    put(2, 6, Zf[0] + 1, 'minecraft:oak_wall_sign[facing=south]', signData('INPUT', 'drop all', 'items here', ''), true);
    const lastS = R - 1, F = faceSouth(lastS) ? 'south' : 'north', ex = lastS % 2 === 0 ? xE : 3, zl = Zf[lastS], sgl = faceSouth(lastS) ? -1 : 1;
    put(ex, 5, zl, 'minecraft:hopper[facing=down]');
    put(ex, 4, zl, `minecraft:chest[facing=${F},type=single]`);
    put(ex, 3, zl, 'minecraft:hopper[facing=down]');
    put(ex, 2, zl, 'minecraft:hopper[facing=down]');
    put(ex, 1, zl, `minecraft:chest[facing=${F},type=single]`);
    put(ex, 1, zl - sgl, `minecraft:oak_wall_sign[facing=${F}]`, signData('OVERFLOW', 'unsorted and', 'unstackable'), true);
    put(ex, 4, zl - sgl, `minecraft:oak_wall_sign[facing=${F}]`, signData('OVERFLOW', '2 (fills last)', ''), true);
    const overflow = [[ex, 1, zl], [ex, 4, zl]];
    // keep the two walls beside the overflow column solid so it stays closed
    for (const y of [2, 3, 4]) for (const dx of [-1, 1]) if (!grid.has(`${ex + dx},${y},${zl}`)) put(ex + dx, y, zl, pal.wall);

    // light in the aisle wall and shift
    const cells = [...grid.values()].sort((a, b) => a.y - b.y || a.late - b.late);
    const sh = z => z - zNorth;
    const out = cells.map(c => { const o = { x: c.x, y: c.y, z: sh(c.z), state: c.state }; if (c.data) o.data = c.data; return o; });
    const ents = entities.map(e => ({ ...e, z: sh(e.z) }));
    const mv = p => [p[0], p[1], sh(p[2])];
    return {
        name: 'Storage Center',
        size: [xE + 2, 10, zSouth - zNorth + 1],
        front: 'south',
        cells: out,
        ports: { in: mv(inputs[0]), out: mv(overflow[0]) },
        entities: ents,
        use: `Enter by the south door, drop everything into the three INPUT chests on the west wall, high above the first hoppers; each of the ${units.length} item kinds lands in its own signed chest, unknown or unstackable items end in the two OVERFLOW chests at the end of the line. Top up nothing: filter hoppers hold ${41} of each item for good.`,
        meta: { items: units.map(u => u.id), skipped, rows: R, perRow: perRowU, chests: chests.map(c => ({ ...c, chest: mv(c.chest), filter: mv(c.filter), drain: mv(c.drain) })), inputs: inputs.map(mv), overflow: overflow.map(mv), line: { xE } },
    };
}
