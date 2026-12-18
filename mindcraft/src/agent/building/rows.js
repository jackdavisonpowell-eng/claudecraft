// Row houses: a few drawings per kind, put up again in other materials and the other way round, so a street fills up
// without a drawing for every door.
const SWAP = { east: 'west', west: 'east' };
const roles = set => Object.fromEntries([...(set || '').matchAll(/([a-z ]+?)\s*=\s*([a-z_]+)/gi)].map(m => [m[1].trim().toLowerCase(), m[2]]));

export function fullOf(stairs, isBlock) {
    const b = stairs.replace(/_stairs$/, '');
    return [b, `${b}s`, `${b}_planks`, `${b}_block`].find(isBlock) || null;
}

export function variant(design, from, to, { mirror = false, isBlock }) {
    const a = roles(from), b = roles(to), swap = new Map();
    for (const k of Object.keys(a)) if (b[k] && a[k] !== b[k] && !swap.has(a[k]) && isBlock(b[k])) swap.set(a[k], b[k]);
    const other = c => (c ? { ...c, block: swap.get(c.block) || c.block, ...(mirror && SWAP[c.facing] ? { facing: SWAP[c.facing] } : {}) } : c);
    const roof = r => {
        if (!r) return r;
        const stairs = swap.get(r.stairs) || (/stairs$/.test(b.roof || '') && r.stairs === a.roof ? b.roof : r.stairs);
        return { ...r, stairs, fill: stairs !== r.stairs ? fullOf(stairs, isBlock) || r.fill : r.fill };
    };
    return {
        ...design, columns: Object.fromEntries(Object.entries(design.columns).map(([ch, st]) => [ch, st.map(other)])), floor: other(design.floor), base: other(design.base), roof: roof(design.roof), tower: roof(design.tower),
        plans: mirror ? design.plans.map(rows => rows.map(r => [...r].reverse().join(''))) : design.plans.map(rows => [...rows]),
    };
}
