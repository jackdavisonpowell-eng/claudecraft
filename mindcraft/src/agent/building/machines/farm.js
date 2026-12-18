// Crop farm: 7 wide, `size` rows deep (1..5, default 5), one crop type. Semi-automatic and honest about it:
//   GROWS by itself (farmland kept wet by a water trough down the middle, lamps for the night).
//   HARVEST is one button: it makes three dispensers put water on the field, the water washes every crop off its soil and the drops
//     flow into hoppers at the far end that fill the FOOD chest. A second press takes the water away again.
//   REPLANTING IS BY HAND: the chest also gets the seeds (or the carrots/potatoes themselves); right click each empty farmland with them.
// Washing ruins unripe crops (they only drop seeds), so press the button when the field is ripe.
// x east, z south, y=0 is the ground layer (farmland / water / hoppers), people stand at y=1 on the walkways x=0 and x=10, or at y=2 on the middle path (x=5) that covers the water trough.
//   z=1 dispenser row (x=2,5,8, each holds a water bucket; 3 apart on purpose: two sources with one flowing cell between them would make that cell a new source and the water could never be switched off), redstone dust on y=2 above it, button on the east outside (10,2,1)
//   z=2 inlet row (no crops, the dispensers set the water here), z=3..2+size crop rows, z=3+size hopper row, chest outside the south wall
// MUST STAY OPEN: the air above the field at y=1 (water needs it), the cells in front of the dispensers (x=2,5,8, z=2), and the chest top.
// Needs: gamerule randomTickSpeed > 0 (default 3) for growth; mob griefing does not matter; peaceful does not matter.
export function farm(options = {}) {
    const crop = ['wheat', 'carrots', 'potatoes', 'beetroots'].includes(options.crop) ? options.crop : 'wheat';
    const D = Math.max(1, Math.min(5, Math.floor(options.size ?? 5)));
    const P = Object.assign({ wall: 'minecraft:quartz_block', floor: 'minecraft:smooth_quartz', trim: 'minecraft:chiseled_quartz_block', glass: 'minecraft:glass', lamp: 'minecraft:sea_lantern', stairs: 'minecraft:quartz_stairs', slab: 'minecraft:quartz_slab' }, options.palette || {});
    const H = 3 + D, w = 11, d = H + 3;
    const map = new Map(), late = [];
    const set = (x, y, z, state, data) => map.set(`${x},${y},${z}`, { x, y, z, state, ...(data ? { data } : {}) });
    const box = (x0, y0, z0, x1, y1, z1, s) => { for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) set(x, y, z, s); };
    const sign = (x, y, z, facing, lines) => late.push({ x, y, z, state: `minecraft:oak_wall_sign[facing=${facing}]`, data: `{front_text:{messages:[${lines.map(t => `{text:${JSON.stringify(t)}}`).join(',')}]}}` });
    box(0, 0, 0, w - 1, 0, d - 1, P.floor);
    box(1, 1, 0, 9, 2, 0, P.wall); box(1, 1, H + 1, 9, 2, H + 1, P.wall);          // north and south wall
    box(1, 1, 1, 1, 2, H, P.wall); box(9, 1, 1, 9, 2, H, P.wall);                  // west and east wall (water stays in)
    for (let z = 1; z <= H; z += 3) { set(1, 3, z, P.lamp); set(9, 3, z, P.lamp); }
    box(2, 0, 2, 8, 0, 2, P.trim);                                                  // inlet row
    for (let z = 3; z <= 2 + D; z++) for (let x = 2; x <= 8; x++) {
        if (x === 5) { set(x, 0, z, 'minecraft:water'); set(x, 1, z, P.trim); continue; }   // covered trough keeps the farmland wet; the cover is a path to walk on (open water here would make the flood run into it and nowhere else)
        set(x, 0, z, 'minecraft:farmland[moisture=7]');
        late.push({ x, y: 1, z, state: `minecraft:${crop}[age=0]` });
    }
    for (let x = 2; x <= 8; x++) set(x, 0, H, x === 8 ? 'minecraft:hopper[facing=south]' : 'minecraft:hopper[facing=east]');
    set(8, 0, H + 1, 'minecraft:hopper[facing=south]');
    set(8, 0, H + 2, 'minecraft:chest[facing=south]');                             // FOOD
    for (const x of [2, 5, 8]) set(x, 1, 1, 'minecraft:dispenser[facing=south]', '{Items:[{Slot:0b,id:"minecraft:water_bucket",count:1}]}');
    for (const x of [3, 4, 6, 7]) set(x, 1, 1, P.wall);
    for (let x = 2; x <= 8; x++) late.push({ x, y: 2, z: 1, state: 'minecraft:redstone_wire' });
    late.push({ x: 10, y: 2, z: 1, state: 'minecraft:stone_button[face=wall,facing=east]' });
    sign(10, 2, 3, 'east', ['HARVEST', 'press the button', 'again = water off', 'ripe crops only']);
    sign(8, 2, H + 2, 'south', ['FOOD', 'chest below', 'seeds = replant', 'by hand']);
    const order = [...map.values()].sort((a, b) => a.y - b.y);
    return {
        name: `${crop[0].toUpperCase()}${crop.slice(1)} farm`, size: [w, 4, d], front: 'south', cells: [...order, ...late],
        ports: { in: [10, 2, 1], out: [8, 0, H + 2], door: [4, 1, d - 1], crops: D * 6 },
        use: `Crops grow by themselves. When the field is ripe press the stone button on the east side: water washes the crops off and the harvest lands in the chest at the south end; press again to stop the water. Replanting is NOT automatic: take the seeds from the chest and right click each empty farmland (${D * 6} spots).`,
    };
}
