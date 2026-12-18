// The job table against the rules it replaced, for every action, with and without an order and a base. No server. Usage: node tests/job_test.mjs
import { jobOf, pauses } from '../mindcraft/src/agent/job.js';
const CHORES = ['gear_up', 'cooking', 'loot_chests', 'tidy_bags', 'item_collecting', 'hunting', 'foraging', 'torch_placing', 'elbow_room', 'idle_staring'];
const MODES = [...CHORES, 'unstuck', 'self_preservation', 'cowardice', 'self_defense', 'night_shelter'];
const LABELS = ['', 'action:build', 'action:armUp', 'action:farmWork', 'action:tidyYard', 'action:layPath', 'action:followPlayer', 'action:collectBlocks', 'action:goToPlayer', 'action:smeltItem', 'mode:self_defense'];
const was = (l, order, m) => /^action:(build|armUp)$/.test(l) && ['gear_up', 'cooking', 'unstuck'].includes(m) || l === 'action:farmWork' && ['gear_up', 'cooking', 'unstuck', 'tidy_bags', 'loot_chests', 'item_collecting'].includes(m) || !!order && l !== 'action:followPlayer' && CHORES.includes(m);
let bad = 0, n = 0;
const same = (what, a, b) => { n++; if (a !== b) { bad++; console.log(`FAIL ${what}: was ${b}, now ${a}`); } };
for (const l of LABELS) {
    same(`pause ${l}`, pauses(l), l.startsWith('action:') && !/build|smelt|hunt|follow|stay|armUp|farmWork|tidyYard|layPath/i.test(l));
    for (const onOrder of [0, 1]) for (const base of [null, { on: false, now: {} }, { on: true, now: null }, { on: true, now: {} }]) {
        const job = jobOf({ actions: { currentActionLabel: l }, onOrder, base }), at = `${l || 'idle'}${onOrder ? ' on order' : ''}${base ? ` base ${base.on}/${!!base.now}` : ''}`;
        for (const m of MODES) same(`${m} during ${at}`, job.waits.includes(m), was(l, onOrder, m));
        same(`spares ${at}`, job.spares, l === 'action:build' || !!base?.on && !!base.now);
        same(`night ${at}`, job.night, base?.on ? 'sleep' : 'mine');
        for (const m of ['self_preservation', 'self_defense', 'cowardice']) same(`danger ${m} ${at}`, job.waits.includes(m), false);
    }
}
console.log(bad ? `FAIL ${bad} of ${n}` : `PASS ${n} cases`);
process.exit(bad ? 1 : 0);
