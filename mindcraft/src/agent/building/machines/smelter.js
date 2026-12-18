// Smelter hall: drop things to smelt into the INPUT chest, fuel into the FUEL chest, finished goods arrive in the OUTPUT chest.
// Pure data, never touches a world. x east, z south, y=0 is the floor layer (people stand at y=1; output hoppers live inside the floor layer).
//   furnace row   z=2, y=1, x = 3 .. n+2   (fronts face the aisle z=3..5, so each one can be opened)
//   input line    hoppers z=2, y=3 flowing east, a hopper above each furnace (y=2) takes from the line into the furnace top
//   fuel line     hoppers z=1, y=2 flowing east, a side hopper per furnace (y=1, z=1) pushes fuel into the furnace
//   output line   hoppers z=2, y=0 under the furnaces flowing east into the OUTPUT chest at (n+4, 0, 2)
// MUST STAY OPEN: the air above the three chests (input (2,5,3), fuel (1,4,2), output (n+4,1,2)), and every hopper cell.
// Honest limits (measured in tests/machine_smelter_test.mjs): the line fills furnace 1 to a full stack before furnace 2 sees anything
// (first furnaces hog), so small loads are NOT spread evenly; loads of n*64 or more keep every furnace busy. A double-chest splitter tree
// was tried and does not work in 1.21.6 (a hopper only sees its own half of a double chest).
// Furnaces take ANY item in the input slot, so an unsmeltable item (dirt) jams the furnace that gets it. Only drop smeltables.
export function smelter(options = {}) {
    const n = Math.max(1, Math.min(16, Math.floor(options.furnaces ?? 8)));
    const type = ['furnace', 'blast_furnace', 'smoker'].includes(options.type) ? options.type : 'furnace';
    const P = Object.assign({ wall: 'minecraft:quartz_block', floor: 'minecraft:smooth_quartz', trim: 'minecraft:chiseled_quartz_block', glass: 'minecraft:glass', lamp: 'minecraft:sea_lantern', stairs: 'minecraft:quartz_stairs', slab: 'minecraft:quartz_slab' }, options.palette || {});
    const w = n + 6, d = 7, h = 7, cx = Math.floor(w / 2);
    const map = new Map(), late = [];
    const set = (x, y, z, state, data) => map.set(`${x},${y},${z}`, { x, y, z, state, ...(data ? { data } : {}) });
    const box = (x0, y0, z0, x1, y1, z1, s) => { for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) set(x, y, z, s); };
    const sign = (x, y, z, facing, lines) => late.push({ x, y, z, state: `minecraft:oak_wall_sign[facing=${facing}]`, data: `{front_text:{messages:[${lines.map(t => `{text:${JSON.stringify(t)}}`).join(',')}]}}` });
    box(0, 0, 0, w - 1, 0, d - 1, P.floor);
    box(0, 1, 0, w - 1, 5, 0, P.wall); box(0, 1, d - 1, w - 1, 5, d - 1, P.wall);
    box(0, 1, 0, 0, 5, d - 1, P.wall); box(w - 1, 1, 0, w - 1, 5, d - 1, P.wall);
    box(0, 6, 0, w - 1, 6, d - 1, P.wall);
    for (const [x, z] of [[0, 0], [w - 1, 0], [0, d - 1], [w - 1, d - 1]]) box(x, 1, z, x, 5, z, P.trim);
    for (let x = 2; x < w - 2; x += 4) { if (Math.abs(x - cx) > 2) box(x, 3, d - 1, x + 1, 4, d - 1, P.glass); box(x, 3, 0, x + 1, 4, 0, P.glass); }
    box(cx - 1, 1, d - 1, cx + 1, 3, d - 1, 'minecraft:air');           // front entrance, three wide, three high
    box(cx - 2, 1, d - 1, cx - 2, 4, d - 1, P.trim); box(cx + 2, 1, d - 1, cx + 2, 4, d - 1, P.trim); box(cx - 1, 4, d - 1, cx + 1, 4, d - 1, P.trim);
    for (let x = 3; x < w - 2; x += 4) { set(x, 6, 3, P.lamp); set(x, 6, 1, P.lamp); }
    for (let i = 0; i < n; i++) {
        const x = 3 + i;
        set(x, 1, 2, `minecraft:${type}[facing=south]`);
        set(x, 2, 2, 'minecraft:hopper[facing=down]');                    // takes items from the input line into the furnace
        set(x, 1, 1, 'minecraft:hopper[facing=south]');                   // pushes fuel into the furnace side
    }
    for (let x = 2; x <= n + 2; x++) set(x, 3, 2, 'minecraft:hopper[facing=east]');
    for (let x = 1; x <= n + 2; x++) set(x, 2, 1, 'minecraft:hopper[facing=east]');
    for (let x = 3; x <= n + 3; x++) set(x, 0, 2, 'minecraft:hopper[facing=east]');
    set(n + 4, 0, 2, 'minecraft:chest[facing=south]');                     // OUTPUT
    set(2, 3, 3, 'minecraft:hopper[facing=north]'); set(2, 4, 3, 'minecraft:chest[facing=east]');   // INPUT
    set(1, 2, 2, 'minecraft:hopper[facing=north]'); set(1, 3, 2, 'minecraft:chest[facing=south]');  // FUEL
    sign(1, 4, 4, 'east', ['SMELT IN', 'chest ahead', 'at head height', '']);
    sign(1, 3, 4, 'east', ['FUEL IN', 'chest behind', 'it, to the left', '']);
    sign(n + 4, 2, 2, 'west', ['OUTPUT', 'chest in the', 'floor below', '']);
    sign(cx, 4, d - 2, 'north', ['SMELTER', `${n} ${type.replace('_', ' ')}s`, '', '']);
    const order = [...map.values()].sort((a, b) => a.y - b.y);
    return {
        name: 'Smelter', size: [w, h, d], front: 'south', cells: [...order, ...late],
        ports: { in: [2, 4, 3], fuel: [1, 3, 2], out: [n + 4, 0, 2], door: [cx, 1, d - 1] },
        use: `Walk in the south door. Put what you want to smelt in the chest at head height on the left, fuel (coal, charcoal) in the chest behind it, take finished goods from the chest in the floor at the east end. ${n} ${type.replace('_', ' ')}s work without redstone, but the first furnaces fill up first, so a small load runs on one or two furnaces; only drop smeltable items.`,
    };
}
