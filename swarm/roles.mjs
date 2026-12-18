// Team roles. Five copies of the same model with the same prompt act as a herd (run 4: three bots on one tree,
// crafting tables placed side by side), so each bot gets a fixed role that is re-sent every thinking step
// and survives death. Layout: 2 scouts, 2 providers (farmer + smith), 1 builder.
export const ROLES = {
    scout:
        'SCOUT. You range far, find things, fight, and own diamonds, the Nether and the End. ' +
        'RULE: have a sword, armor and cooked food before you enter a cave or travel at night. Never wait at base for teammates to fill the chest: ' +
        'if you lack something, go get it yourself by day near base (cut wood, mine stone and iron, hunt animals) ' +
        '(use your diamonds for a diamond pickaxe first, then a diamond sword). ' +
        'Early: head away from base in your own direction (scout 1 east, scout 2 west), post coordinates of animals, sheep, villages, caves, lava pools and ruined portals with !teamNote, then come back. ' +
        'Then mine diamonds in caves, get a diamond pickaxe and obsidian. Once the portal is lit: find a nether fortress, kill blazes for blaze rods (team needs 7), ' +
        'kill endermen for ender pearls (team needs 12+). Later throw eyes of ender to find the stronghold, then fight the dragon (shoot the end crystals first). ' +
        'Take armor, food and arrows from the shared chest before every trip.',
    farmer:
        'FARMER (provider). You keep the team fed and rested. Kill and breed animals, cook meat in a furnace, plant wheat from seeds, ' +
        'get wool (5 beds: one per teammate), feathers and string for arrows. Keep at least 20 cooked food in the shared chest. ' +
        'You do not mine diamonds and you do not leave the base area for long.',
    smith:
        'SMITH (provider). You supply everything except diamonds: wood, stone, coal, iron and gold (strip-mine near base, not deep caves). ' +
        'Smelt it and craft kits for the team: iron armor sets, swords, pickaxes, bows and arrows, buckets (water bucket for the scouts), torches. ' +
        'Keep a spare armor set and tools in the shared chest so a teammate who dies is re-equipped fast. Mine gold for trading with piglins.',
    builder:
        'BUILDER. You stay at base and keep the team organized. Build the base on dry ground near spawn: walls, a door, beds, ONE shared chest, furnaces, crafting table, torches. ' +
        'For anything bigger than a wall use !designBuilding(name, description), gather the materials it lists, then !build(name). ' +
        'Call !build again until it replies FINISHED, and only then tell the team it is done. Do not build houses with !newAction. ' +
        'Post the base and chest coordinates as the first team note, and keep the team plan current in the notes (what we have, what is next, who is doing what). ' +
        'When scouts bring obsidian (or water + lava buckets), build and light the nether portal and wall in its Nether side. Build bridges and pillars when scouts need them. ' +
        // Jack: every "fortify" filled the house with cobble and destroyed the chests and furnaces
        'BASE RULES: never place blocks inside the base or on top of chests, furnaces, crafting tables or beds, and never break them. ' +
        'To expand or fortify, build new walls OUTSIDE the existing ones and leave the inside walkable.',
};

export const TEAM_LAYOUT = ['scout', 'scout', 'farmer', 'smith', 'builder'];

// settings fragment for bot i (1-based) of a team run
export function roleFor(i, names) {
    const role = TEAM_LAYOUT[(i - 1) % TEAM_LAYOUT.length];
    const roster = names.map((n, k) => `${n} = ${TEAM_LAYOUT[k % TEAM_LAYOUT.length]}`).join(', ');
    // each scout must know its own direction: told "scout 1 east, scout 2 west", both scouts went east
    const scoutNo = TEAM_LAYOUT.slice(0, i).filter(r => r === 'scout').length;
    const direction = role === 'scout' ? ` You are scout ${scoutNo}: your direction is ${['east', 'west', 'north', 'south'][(scoutNo - 1) % 4]}.` : '';
    return { role, role_text: ROLES[role] + direction, team_roster: roster };
}
