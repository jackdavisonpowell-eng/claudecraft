// Elevator: a tower of identical lift rooms, one per floor, 2 to 8 floors. People step into the room of their floor, press the button of the floor they want
// (or step on the UP / DOWN plate for one floor) and are put down in the same spot of that floor's room. It is a teleport lift, instant: nobody ever hangs over
// an open shaft, falls, or gets squeezed into a floor, because every room is a closed cabin with a floor and a ceiling and the arrival spot is always clear floor.
// Everything that lives or walks in the cabin goes along (players, villagers, animals), not items or markers.
// elevator({ floors = 4, storey = 5, palette }): floors 2..8, storey 4..12 = blocks from one floor surface to the next (the building around draws its floors at y = i * storey, people stand at i * storey + 1).
// Size [max(5, floors) + 2, floors * storey, 6]. x east, z south, y=0 floor layer of the ground floor. The entrance of every floor is on the SOUTH side (z=5), 3 wide
// at x = cx-1 .. cx+1 (cx = floor((interior width + 1) / 2)), 3 high (2 when storey is 4). Back wall z=0..1 holds the command blocks (z=0) and the buttons (z=1).
// Cabin inside: x 1..interior width, z 2..4, y i*storey+1 .. i*storey+storey-2. Buttons on the back wall (z=2 side), one per floor, left to right = floor 1 up.
// UP plate (x=1, z=4) and DOWN plate (x=interior width, z=4) on the side walls.
// REAL REDSTONE: buttons and pressure plates power the command block behind them. COMMAND BLOCKS: the move (execute as ... run tp). Needs execute, tp, selectors.
// MUST STAY OPEN: the cabin air and the door cells on every floor, plus the cells in front of each door (z=6) so people can step in. Nothing else.
// Set `gamerule commandBlockOutput false` in the world yourself, or every ride writes a line into op chat. The machine does not touch gamerules.
import { chain, signData } from './commands.js';

export function elevator(options = {}) {
    const F = Math.max(2, Math.min(8, Math.floor(options.floors ?? 4))), S = Math.max(4, Math.min(12, Math.floor(options.storey ?? 5)));
    const P = Object.assign({ wall: 'minecraft:quartz_block', floor: 'minecraft:smooth_quartz', trim: 'minecraft:chiseled_quartz_block', glass: 'minecraft:glass', lamp: 'minecraft:sea_lantern', stairs: 'minecraft:quartz_stairs', slab: 'minecraft:quartz_slab' }, options.palette || {});
    const Wc = Math.max(5, F), cx = Math.floor((Wc + 1) / 2), w = Wc + 2, h = F * S, d = 6, size = [w, h, d], AIR = 'minecraft:air', doorH = Math.min(3, S - 2);
    const map = new Map(), late = [];
    const set = (x, y, z, state, data) => map.set(`${x},${y},${z}`, { x, y, z, state, ...(data ? { data } : {}) });
    const box = (x0, y0, z0, x1, y1, z1, s) => { for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) set(x, y, z, s); };
    const put = cells => { for (const c of cells) map.set(`${c.x},${c.y},${c.z}`, c); };
    const sign = (x, y, z, facing, lines) => late.push({ x, y, z, state: `minecraft:oak_wall_sign[facing=${facing}]`, data: signData(lines) });
    const living = ['item', 'experience_orb', 'marker', 'armor_stand', 'area_effect_cloud', 'interaction', 'item_display', 'block_display', 'text_display', 'arrow', 'falling_block', 'tnt'].map(t => `type=!${t}`).join(',');
    // move whoever stands in the cabin of floor `from` to the same-named spot of floor `to`
    const ride = (from, to, cell) => r => {
        const y0 = from * S, b = r.box(1, y0 + 1, 2, Wc, y0 + S - 2, 4), at = [cx - cell[0] - b.off[0], to * S + 1 - cell[1] - 0.5 - b.off[1], 3 - cell[2] - b.off[2]];
        return `execute positioned ${b.pos} as @e[${b.sel},${living}] run tp @s ${at.map(v => (v === 0 ? '~' : `~${v}`)).join(' ')}`;
    };
    const cmd = (cell, from, to) => put(chain([cell, [cell[0], cell[1] + 1, cell[2]]], [ride(from, to, cell)], size));
    for (let i = 0; i < F; i++) {
        const y0 = i * S;
        box(0, y0, 0, w - 1, y0, d - 1, P.floor); box(0, y0 + 1, 0, w - 1, y0 + S - 1, d - 1, P.wall);
        box(1, y0 + 1, 2, Wc, y0 + S - 2, 4, AIR);                                             // the cabin
        box(cx - 1, y0 + 1, d - 1, cx + 1, y0 + doorH, d - 1, AIR);                           // the door
        box(cx - 2, y0 + 1, d - 1, cx - 2, y0 + S - 2, d - 1, P.trim); box(cx + 2, y0 + 1, d - 1, cx + 2, y0 + S - 2, d - 1, P.trim);
        box(cx - 1, y0 + doorH + 1, d - 1, cx + 1, y0 + doorH + 1, d - 1, P.trim);
        set(cx, y0 + S - 1, 3, P.lamp);
        for (let f = 0; f < F; f++) {
            const x = 1 + f;
            late.push({ x, y: y0 + 2, z: 2, state: 'minecraft:stone_button[face=wall,facing=south]' });
            sign(x, y0 + 1, 2, 'south', ['FLOOR', String(f + 1), f === i ? 'you are here' : '']);
            if (f !== i) cmd([x, y0 + 2, 0], i, f);
        }
        if (i < F - 1) { late.push({ x: 1, y: y0 + 1, z: 4, state: 'minecraft:stone_pressure_plate' }); cmd([0, y0, 4], i, i + 1); sign(1, y0 + 2, 4, 'east', ['UP', 'step here', 'one floor']); }
        if (i > 0) { late.push({ x: Wc, y: y0 + 1, z: 4, state: 'minecraft:stone_pressure_plate' }); cmd([w - 1, y0, 4], i, i - 1); sign(Wc, y0 + 2, 4, 'west', ['DOWN', 'step here', 'one floor']); }
    }
    return {
        name: `Elevator ${F} floors`, size, front: 'south', cells: [...[...map.values()].sort((a, b) => a.y - b.y), ...late],
        ports: { in: [cx, 1, d - 1], out: [cx, (F - 1) * S + 1, d - 1], door: [cx, 1, d - 1], floors: F, storey: S, cab: [cx, 3], buttons: Array.from({ length: F }, (_, f) => [1 + f, 2, 2]), up: [1, 1, 4], down: [Wc, 1, 4] },
        use: `Walk in at the south door of any floor. Press the button on the back wall for the floor you want (they run left to right from floor 1), or step on the UP plate (left) or DOWN plate (right) to move one floor. ${F} floors, ${S} blocks apart.`,
    };
}
