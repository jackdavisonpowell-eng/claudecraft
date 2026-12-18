// What he is doing, and what that means for his reflexes, in one place. One bot, one codebase: a job is something he has been
// asked to do, never another version of him. Before this every reflex looked at the running action by itself, and rules that were
// right for a solo run (pause after 200 seconds, bury the spare blocks) broke farming, mining and building without a single test failing.
//
//   waits    reflexes that stay out of it until the job is done. Danger never waits: fighting, air, fire and food are not on any list
//   pauses   stops after 200 seconds so the model can say "go on". Only for work the model ordered and has to think about
//   spares   what he has too much of is material, not junk, and there is no time for chests by the wayside
//   night    'mine' = dug in with a pickaxe he mines on, 'sleep' = he waits for the morning
const CHORES = ['gear_up', 'cooking', 'loot_chests', 'tidy_bags', 'item_collecting', 'hunting', 'foraging', 'torch_placing', 'elbow_room', 'idle_staring'];
const JOBS = {
    free: { waits: [], pauses: true, spares: false },
    order: { waits: CHORES, pauses: true, spares: false }, // nothing comes between a player and what that player asked for
    follow: { waits: [], pauses: false, spares: false },
    build: { waits: ['gear_up', 'cooking', 'unstuck'], pauses: false, spares: true }, // gear_up made a sword out of the walls; every step has its own time limit
    mine: { waits: ['gear_up', 'cooking', 'unstuck'], pauses: false, spares: false },
    farm: { waits: ['gear_up', 'cooking', 'unstuck', 'tidy_bags', 'loot_chests', 'item_collecting'], pauses: false, spares: false },
    yard: { waits: [], pauses: false, spares: false },
};
const LABELS = { 'action:followPlayer': 'follow', 'action:build': 'build', 'action:city': 'build', 'action:armUp': 'mine', 'action:farmWork': 'farm', 'action:tidyYard': 'yard', 'action:layPath': 'yard' };

export function jobOf(agent) {
    const label = agent.actions.currentActionLabel || '', own = LABELS[label], name = own || (agent.onOrder ? 'order' : 'free'), job = JOBS[name], keeper = !!agent.base?.on;
    return {
        name, keeper,
        waits: agent.onOrder && name !== 'follow' ? [...new Set([...job.waits, ...CHORES])] : job.waits,
        pauses: job.pauses,
        spares: job.spares || keeper && !!agent.base.now, // also between two goes at the same building
        night: keeper ? 'sleep' : 'mine',
    };
}

// asked before an action runs, by its label: these take as long as they take
export const pauses = label => label.startsWith('action:') && !/build|smelt|hunt|follow|stay/i.test(label) && JOBS[LABELS[label] || 'free'].pauses;
