// How big he thinks. A first house that never gets done helps nobody, and a base of nothing but huts is no base: what he may take
// on grows with what stands and with what he wears.
export const STAGES = [null,
    { level: 1, from: 0, enough: 200, iron: 0, part: 0, // things to dig and chop for one project: about a quarter of an hour for one pair of hands
        scale: 'So a project is small and cheap, mostly wood with a little stone and no metal: one building, 5 to 11 blocks on each side, one storey unless there is a good reason.',
        stuff: 'wood, cobblestone, coal and dirt',
        smaller: 'One person gathers everything by hand, so it has to be small and cheap: low or open sides, mostly wood, hardly any stone, nothing made of metal.' },
    { level: 2, from: 3, enough: 600, iron: 8, part: 300,
        cheer: 'The basics stand, so from now on I am building bigger.',
        scale: 'The basics stand and there is time, so think bigger than a hut: one proper building, 9 to 15 blocks on each side, usually two storeys, with plenty of stone in it.',
        stuff: 'wood, cobblestone, coal, dirt, glass and a few pieces of iron',
        extra: 'Between 9 and 15 blocks on each side, whatever suits the order. Stone for the base and the frame, wood for the rest.',
        smaller: 'Keep the idea, but make it a good deal smaller: fewer squares on each side, or a second storey over only a part of it.' },
    { level: 3, from: 6, enough: 1600, iron: 24, part: 300,
        cheer: 'Iron on, everything we need stands. Time for something big.',
        scale: 'Everything needed for daily life stands and he is well armed, so now come the landmarks that make this place worth coming home to: one large building, 13 to 19 blocks on each side, two or three storeys or with towers. He works on it for days, load by load, so size is no reason to hold back, and it does not have to be useful for survival.',
        stuff: 'wood, cobblestone, coal, dirt, glass and some iron',
        extra: 'Between 13 and 19 blocks on each side, whatever suits the order. Mostly stone, with wood for floors, roofs and furniture.',
        big: true,
        smaller: 'Keep the idea and the silhouette, but make it a good deal smaller: fewer squares on each side, or one storey less.' },
];

// wearing most of an iron set, with a weapon and a pickaxe to match
export const ready = (bot, pieces, geared) => geared && pieces >= 4 && bot.inventory.items().some(i => /^(iron|diamond|netherite)_pickaxe$/.test(i.name));

export function stageOf({ done, field, ready }) {
    if (done < STAGES[2].from || !(field?.sown || field?.none)) return 1; // a home, a place for things and something to eat come first
    return done >= STAGES[3].from && ready ? 3 : 2;
}
