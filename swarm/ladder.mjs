// Ladder scoring shared by score.mjs (CLI) and board.mjs (live page).
// Reads each world's saved advancements and stats: the server writes these (autosave every ~5 min),
// so scores can lag the game but can't be faked by a bot.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export const RUNS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'runs');

// Rungs from wood to the dragon, grouped into phases. A rung passes on a vanilla advancement (adv),
// a stats check (stat = [category, item regex], at least `min`), or time alive in ticks (alive).
// Bots can hit rungs out of order; `rung` is the highest one passed, `points` how many.
export const LADDER = [
    { phase: 'wood', rung: 'log', stat: ['mined', /_log$/] },
    { phase: 'wood', rung: 'crafting table', adv: 'story/root' },
    { phase: 'wood', rung: 'wooden pickaxe', stat: ['crafted', /:wooden_pickaxe$/] },
    { phase: 'stone', rung: 'cobblestone', adv: 'story/mine_stone' },
    { phase: 'stone', rung: 'stone pickaxe', adv: 'story/upgrade_tools' },
    { phase: 'stone', rung: 'furnace', stat: ['crafted', /:furnace$/] },
    { phase: 'survive', rung: 'ate food', adv: 'husbandry/root' },
    { phase: 'survive', rung: 'bed', stat: ['crafted', /_bed$/] },
    { phase: 'survive', rung: 'full day alive', alive: 24000 },
    { phase: 'iron', rung: 'iron ore', stat: ['mined', /iron_ore$/] },
    { phase: 'iron', rung: 'iron ingot', adv: 'story/smelt_iron' },
    { phase: 'iron', rung: 'iron pickaxe', adv: 'story/iron_tools' },
    { phase: 'iron', rung: 'iron armor', adv: 'story/obtain_armor' },
    { phase: 'iron', rung: 'bucket', stat: ['crafted', /:bucket$/] },
    { phase: 'diamond', rung: 'diamond', adv: 'story/mine_diamond' },
    { phase: 'diamond', rung: 'diamond pickaxe', stat: ['crafted', /:diamond_pickaxe$/] },
    { phase: 'portal', rung: '10 obsidian', stat: ['picked_up', /:obsidian$/], min: 10 },
    { phase: 'portal', rung: 'flint and steel', stat: ['crafted', /:flint_and_steel$/] },
    { phase: 'portal', rung: 'NETHER', adv: 'story/enter_the_nether' },
    { phase: 'nether', rung: 'fortress', adv: 'nether/find_fortress' },
    { phase: 'nether', rung: 'blaze rod', adv: 'nether/obtain_blaze_rod' },
    { phase: 'nether', rung: 'ender pearl', stat: ['picked_up', /:ender_pearl$/] },
    { phase: 'end', rung: 'eye of ender', stat: ['crafted', /:ender_eye$/] },
    { phase: 'end', rung: 'stronghold', adv: 'story/follow_ender_eye' },
    { phase: 'end', rung: 'the end', adv: 'story/enter_the_end' },
    { phase: 'end', rung: 'DRAGON', adv: 'end/kill_dragon' },
];

const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

export const latestRunId = () => fs.readFileSync(path.join(RUNS, 'latest.txt'), 'utf8').trim();
export const loadManifest = runId => readJson(path.join(RUNS, runId, 'manifest.json'));

// offline-mode player UUID (what the server names each player's advancement/stats file)
function offlineUuid(name) {
    const h = crypto.createHash('md5').update('OfflinePlayer:' + name).digest();
    h[6] = (h[6] & 0x0f) | 0x30; h[8] = (h[8] & 0x3f) | 0x80;
    const x = h.toString('hex');
    return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

export function scoreInstance(inst) {
    const world = path.join(inst.dir, 'world');
    const advDir = path.join(world, 'advancements');
    const advFile = fs.existsSync(path.join(advDir, offlineUuid(inst.name) + '.json')) && offlineUuid(inst.name) + '.json';
    if (!advFile) return { name: inst.name, rung: -1 };
    const adv = readJson(path.join(advDir, advFile)) || {};
    const stats = (readJson(path.join(world, 'stats', advFile)) || {}).stats || {};
    const custom = stats['minecraft:custom'] || {};
    const count = (cat, re) => Object.entries(stats['minecraft:' + cat] || {}).reduce((n, [k, v]) => re.test(k) ? n + v : n, 0);

    const passed = LADDER.map(r => {
        if (r.adv) return !!adv['minecraft:' + r.adv]?.done;
        if (r.stat) return count(r.stat[0], r.stat[1]) >= (r.min || 1);
        if (r.alive) return (custom['minecraft:time_since_death'] || 0) >= r.alive;
        return false;
    });
    const rung = passed.lastIndexOf(true);
    const a = LADDER[rung]?.adv && adv['minecraft:' + LADDER[rung].adv];
    const when = a ? Object.values(a.criteria).sort().pop() : null;
    return {
        name: inst.name, rung, when, passed,
        at: LADDER.map((r, i) => r.adv && passed[i] ? Date.parse(Object.values(adv['minecraft:' + r.adv].criteria).sort().pop()) || null : null), points: passed.filter(Boolean).length,
        deaths: custom['minecraft:deaths'] || 0,
        kills: Object.values(stats['minecraft:killed'] || {}).reduce((n, v) => n + v, 0),
        playMin: Math.round((custom['minecraft:play_time'] || 0) / 1200),
    };
}

// Live extras from the bot's own log: what it last said, and how often its process restarted.
function botActivity(inst) {
    let log = '';
    try { log = fs.readFileSync(path.join(inst.botDir ?? inst.dir, 'bot.log'), 'utf8'); } catch { return {}; }
    const said = [...log.matchAll(/^Generated response: (.+)$/gm)].map(m => m[1].replace(/!\w+.*$/, '').trim()).filter(Boolean);
    return { lastSaid: said.at(-1) || '', restarts: (log.match(/Agent process restarted\./g) || []).length };
}

// Live event feed from the server log(s): deaths and advancements, newest first. No autosave lag.
const DEATH = /^\[(\d\d:\d\d:\d\d)\] \[Server thread\/INFO\]: (\w+) (was .+|drowned.*|fell .+|tried to swim in lava.*|burned to death|went up in flames|blew up|starved to death|suffocated.*|hit the ground too hard.*|died)$/;
const ADV = /^\[(\d\d:\d\d:\d\d)\] \[Server thread\/INFO\]: (\w+) has (?:made the advancement|completed the challenge|reached the goal) \[(.+)\]$/;
function events(manifest) {
    const names = new Set(manifest.instances.map(i => i.name));
    const out = [];
    for (const dir of new Set(manifest.instances.map(i => i.dir))) {
        let lines = [];
        try { lines = fs.readFileSync(path.join(dir, 'server.log'), 'utf8').split(/\r?\n/); } catch { continue; }
        for (const line of lines) {
            let m;
            if ((m = line.match(DEATH)) && names.has(m[2])) out.push({ time: m[1], bot: m[2], kind: 'death', text: m[3] });
            else if ((m = line.match(ADV)) && names.has(m[2])) out.push({ time: m[1], bot: m[2], kind: 'advancement', text: m[3] });
        }
    }
    return out.sort((a, b) => b.time.localeCompare(a.time)).slice(0, 25);
}

export function scoreRun(runId = latestRunId()) {
    const manifest = loadManifest(runId);
    const rows = manifest.instances.map(inst => ({ ...scoreInstance(inst), ...botActivity(inst) }));
    for (const r of rows) r.role = manifest.instances.find(inst => inst.name === r.name)?.settings?.role;
    rows.sort((a, b) => b.rung - a.rung || b.points - a.points);
    if (manifest.team) {
        // team row: a rung counts once any teammate has passed it
        const passed = LADDER.map((_, i) => rows.some(r => r.passed?.[i]));
        rows.unshift({ name: 'TEAM', team: true, passed, rung: passed.lastIndexOf(true), points: passed.filter(Boolean).length,
            deaths: rows.reduce((n, r) => n + (r.deaths || 0), 0), kills: rows.reduce((n, r) => n + (r.kills || 0), 0), restarts: rows.reduce((n, r) => n + (r.restarts || 0), 0), lastSaid: '' });
    }
    return { runId, started: manifest.started, team: !!manifest.team, rows, events: events(manifest) };
}
