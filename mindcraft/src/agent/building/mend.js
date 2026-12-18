// What a builder could not reach or set right, the server lays. Blocks that hang on others, or come in two halves, stay
// with the builders: a bare /setblock gets those wrong.
export function stateOf(w) {
    const p = {};
    if (w.block === 'water' || w.block === 'lava' || w.block === 'bed' || /door$|_bed$|torch|sign$|banner|button|lever|ladder|vine|lantern$|coral|kelp|seagrass|bell$|rail$/.test(w.block)) return null;
    if (/stairs$/.test(w.block)) { p.facing = w.facing; p.half = w.half || 'bottom'; } else if (/slab$/.test(w.block)) p.type = w.half || 'bottom';
    else if (w.axis) p.axis = w.axis;
    else if (w.facing || w.half || w.open) return null;
    const given = Object.entries(p).filter(([, v]) => v);
    return w.block + (given.length ? `[${given.map(e => e.join('=')).join(',')}]` : '');
}
// -> server commands, from the ground up
export const mending = work => work.map(w => [w.pos, stateOf(w)]).filter(([, s]) => s).sort((a, b) => a[0].y - b[0].y).map(([p, s]) => `setblock ${p.x} ${p.y} ${p.z} ${s}`);
