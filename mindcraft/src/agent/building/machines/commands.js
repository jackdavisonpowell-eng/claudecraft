// Command blocks for machines. Every command is written against machine cells and turned into ~ offsets from the block that runs it,
// so the machine works wherever it is placed. A reference outside the machine box throws while the machine is built, not in the world.
const V = { east: [1, 0, 0], west: [-1, 0, 0], up: [0, 1, 0], down: [0, -1, 0], south: [0, 0, 1], north: [0, 0, -1] };
export const vec = n => V[n];
export const nameOf = ([x, y, z]) => Object.keys(V).find(k => V[k][0] === x && V[k][1] === y && V[k][2] === z);
const t = n => `~${n === 0 ? '' : n}`;

// `r` is handed to a command function: r.p(x,y,z) or r.p([x,y,z]) is a block position, r.box(x0,y0,z0,x1,y1,z1) a selector box over those whole cells
export function rel(b, size) {
    const inside = (x, y, z) => { if (x < 0 || y < 0 || z < 0 || x >= size[0] || y >= size[1] || z >= size[2]) throw new Error(`command block ${b} reaches outside the box: ${x},${y},${z}`); };
    return {
        p: (x, y, z) => { if (Array.isArray(x)) [x, y, z] = x; inside(x, y, z); return `${t(x - b[0])} ${t(y - b[1])} ${t(z - b[2])}`; },
        // selectors cannot take ~ coordinates, so a box is `execute positioned <corner> as @e[dx,dy,dz]`; `off` is the corner's offset from the block, for commands that run inside it
        box: (x0, y0, z0, x1, y1, z1) => { inside(x0, y0, z0); inside(x1, y1, z1); const off = [x0 - b[0] - 0.5, y0 - b[1] - 0.5, z0 - b[2] - 0.5]; return { off, pos: `${t(off[0])} ${t(off[1])} ${t(off[2])}`, sel: `dx=${x1 - x0},dy=${y1 - y0},dz=${z1 - z0}` }; },
    };
}

// cells run in order, each next to the one before; cmds are strings or r => string. The first block is `head` (impulse = needs a pulse, repeating = needs power,
// both only run when powered), the rest are always-active chain blocks. The last block points at the next cell of `cells` (keep one spare, never a command block).
export function chain(cells, cmds, size, head = 'impulse') {
    if (cells.length <= cmds.length) throw new Error('chain needs one spare cell after the last command');
    return cmds.map((c, i) => {
        const b = cells[i], n = cells[i + 1], text = typeof c === 'function' ? c(rel(b, size)) : c;
        if (text.includes("'")) throw new Error(`no ' in a command: ${text}`);
        const kind = i === 0 ? ({ impulse: 'command_block', repeating: 'repeating_command_block' }[head]) : 'chain_command_block';
        return { x: b[0], y: b[1], z: b[2], state: `minecraft:${kind}[facing=${nameOf(n.map((v, k) => v - b[k]))}]`, data: `{Command:'${text}',auto:${i === 0 ? '0b' : '1b'}}` };
    });
}

// a path through an A x B x C block that never jumps: A runs back and forth along every row, B steps the rows, C the planes
export function snake(A, B, C, at) {
    const out = []; let row = 0;
    for (let c = 0; c < C; c++) for (let j = 0; j < B; j++, row++) {
        const b = c % 2 ? B - 1 - j : j;
        for (let i = 0; i < A; i++) out.push(at(row % 2 ? A - 1 - i : i, b, c));
    }
    return out;
}

// sign text goes into NBT as plain strings; JSON strings in a sign's messages show up blank in 1.21.6
export const signData = lines => `{front_text:{messages:[${[0, 1, 2, 3].map(i => `{text:"${lines[i] || ''}"}`).join(',')}]}}`;
export const signSet = (pos, lines) => `data modify block ${pos} front_text.messages set value [${[0, 1, 2, 3].map(i => `{text:"${lines[i] || ''}"}`).join(',')}]`;
