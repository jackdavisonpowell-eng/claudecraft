// The machines that passed their test in a real world, by the name a plan calls them.
import { storage } from './storage.js';
import { smelter } from './smelter.js';
import { farm } from './farm.js';
import { arcade } from './arcade.js';
import { elevator } from './elevator.js';
import { lightshow } from './lightshow.js';

const FEW = ['cobblestone', 'dirt', 'oak_log', 'stone', 'coal', 'iron_ingot', 'gold_ingot', 'diamond', 'redstone', 'wheat', 'bread', 'glass'];
export const MACHINES = {
    storage: o => storage(o.kinds === 'all' ? { palette: o.palette } : { perRow: o.perRow, palette: o.palette, items: Array.isArray(o.kinds) && o.kinds.length ? o.kinds.map(String).slice(0, 85) : FEW }),
    smelter: o => smelter(o),
    farm: o => farm(o),
    arcade: o => arcade(o),
    elevator: o => elevator({ ...o, floors: Math.max(2, Math.min(8, Math.round(+o.floors || 4))), storey: Math.max(4, Math.min(12, Math.round(+o.storey || 6))) }),
    lightshow: o => lightshow({ ...o, width: Math.max(4, Math.min(32, Math.round(+o.width || 16))), height: Math.max(2, Math.min(16, Math.round(+o.height || 8))) }),
};
// arcades and light shows keep their score under a name of their own, it has to stay the same for good
export const named = p => { if (/^(arcade|lightshow)$/.test(p.machine)) p.options = { id: Math.random().toString(36).slice(2, 7), ...p.options }; return p; };
// a part of a plan -> the machine, or null when there is none of that name
export const machineOf = p => (MACHINES[p.machine] ? MACHINES[p.machine](p.options || {}) : null);
