// A/B test of the survival reflexes with no model: real Mindcraft bots, a fake LLM that only ever says "keep chopping",
// and a throwaway server that throws the same threats at every bot.
// Usage: node tests/survival_arena.mjs [--old <dir of another mindcraft copy>] [--new <dir>] [--bots 3] [--only creeper,ambush,skeleton,pack,drown,night] [--kit stone_sword] [--health 14]
import { spawn, execSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const opt = (name, d) => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : d;
const OLD = opt('--old', null), NEW = opt('--new', path.join(ROOT, 'mindcraft')), N = Number(opt('--bots', 3)), ONLY = opt('--only', 'creeper,skeleton,pack,drown,night').split(',');
const HEALTH = Number(opt('--health', 0)); // not everyone meets a creeper at full health
const SHIFT = Number(opt('--shift', 0)); // run two of these at once
const PORT = 55931 + SHIFT, LLM_PORT = 18999 + SHIFT, MIND = 8290 + SHIFT, SPACING = 260;
const KIT = opt('--kit', '') ? opt('--kit').split(',') : []; // default naked: every traced death in run 4 was
const dir = path.join(ROOT, 'testserver', `arena${SHIFT || ''}`);
const sleep = ms => new Promise(r => setTimeout(r, ms));

const WORK = ['!collectBlocks("oak_log", 3)', '!collectBlocks("dirt", 4)', '!collectBlocks("birch_log", 3)', '!searchForEntity("sheep", 64)'];
let calls = 0;
http.createServer((req, res) => {
    req.resume().on('end', () => {
        res.setHeader('content-type', 'application/json');
        const message = { role: 'assistant', content: WORK[calls++ % WORK.length] };
        setTimeout(() => res.end(JSON.stringify({ id: 'x', object: 'chat.completion', choices: [{ index: 0, finish_reason: 'stop', message }], usage: {} })), 2000);
    });
}).listen(LLM_PORT, '127.0.0.1');

fs.rmSync(path.join(dir, 'world'), { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
fs.writeFileSync(path.join(dir, 'server.properties'), ['server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false',
    'enforce-secure-profile=false', 'level-seed=150420178795812', 'difficulty=normal', 'spawn-protection=0',
    'view-distance=6', 'simulation-distance=6', 'max-tick-time=-1'].join('\n') + '\n');
const server = spawn(path.join(ROOT, 'runtime/java/bin/java.exe'), ['-Xmx1500M', '-jar', path.join(ROOT, 'server/server.jar'), 'nogui'],
    { cwd: dir, windowsHide: true });
let log = '';
server.stdout.on('data', d => { log += d; });
const cmd = c => server.stdin.write(c + '\n');
while (!log.includes('Done (')) await sleep(500);

const bots = [];
for (const [tag, home] of [...(OLD ? [['old', OLD]] : []), ['new', NEW]])
    for (let i = 1; i <= N; i++) bots.push({ name: `${tag}_${i}`, tag, home });
bots.forEach((b, i) => {
    const profile = path.join(dir, `${b.name}.json`);
    fs.rmSync(path.join(b.home, 'bots', b.name), { recursive: true, force: true });
    fs.writeFileSync(profile, JSON.stringify({ name: b.name, cooldown: 3000, model: { api: 'vllm', model: 'fake', url: `http://127.0.0.1:${LLM_PORT}/v1` } }));
    const out = fs.openSync(path.join(dir, `${b.name}.log`), 'w');
    b.proc = spawn(path.join(ROOT, 'runtime/node/node.exe'), ['main.js'], {
        cwd: b.home, windowsHide: true, stdio: ['ignore', out, out],
        env: {
            ...process.env, MINECRAFT_PORT: String(PORT), MINDSERVER_PORT: String(MIND + i), PROFILES: JSON.stringify([profile]),
            SETTINGS_JSON: JSON.stringify({ auto_open_ui: false, base_profile: 'survival', chat_ingame: false, narrate_behavior: false,
                only_chat_with: ['nobody'], trace_file: path.join(dir, `${b.name}.trace.jsonl`), init_message: 'Use !goal("gather wood")' }),
        },
    });
});
// only ever stops the processes started above
const cleanup = () => {
    for (const b of bots) try { execSync(`taskkill /T /F /PID ${b.proc.pid}`, { stdio: 'ignore' }); } catch { /* gone */ }
    cmd('stop');
};
process.on('SIGINT', () => { cleanup(); process.exit(1); });
for (let t = 0; t < 120 && !bots.every(b => log.includes(`${b.name} joined`)); t++) await sleep(1000);
console.log('joined:', bots.filter(b => log.includes(`${b.name} joined`)).map(b => b.name).join(' '));

// one dry home per bot, found once: spreading players into new terrain every round stalled the server for a minute
cmd('gamerule doDaylightCycle false');
cmd('time set 6000');
const said = async (from, re, ms = 90000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) {
        if (re.test(log.slice(from))) return true;
        if (/No (entity|player) was found/.test(log.slice(from))) return false; // dropped out, it will rejoin
    }
    return false;
};
for (const [i, b] of bots.entries()) {
    // old_i and new_i get the same spot: a beach start killed one side five times and said nothing about the code
    if (OLD && i >= N) { b.home_pos = bots[i - N].home_pos; cmd(`spawnpoint ${b.name} ${b.home_pos.join(' ')}`); continue; }
    for (let attempt = 0; attempt < 8 && !b.home_pos; attempt++) {
        let from = log.length;
        cmd(`spreadplayers ${i * SPACING} ${attempt * 200} 0 24 false ${b.name}`);
        if (!await said(from, /Spread 1|Could not spread/) || !/Spread 1/.test(log.slice(from))) { await sleep(3000); continue; }
        await sleep(1500);
        from = log.length;
        cmd(`data get entity ${b.name} Pos`);
        if (!await said(from, /entity data: \[/)) continue;
        b.home_pos = log.slice(from).match(/entity data: \[([^\]]+)\]/)[1].split(',').map(v => Math.floor(parseFloat(v)));
        cmd(`spawnpoint ${b.name} ${b.home_pos.join(' ')}`);
    }
    if (!b.home_pos) { console.log(`no dry home for ${b.name}`); cleanup(); process.exit(2); }
}
console.log('homes:', bots.map(b => b.home_pos.join(',')).join(' | '));

const DEATH = /INFO\]: ((?:old|new)_\d) (was|drowned|fell|burned|tried|hit|died|suffocated|went|blew|starved|froze|walked|experienced)(.*)/g;
const results = {};
const score = async (test, from) => {
    const deaths = [...log.slice(from).matchAll(DEATH)].map(m => ({ name: m[1], how: m[2] + m[3].trimEnd() }));
    // a bot that dropped out can't die: never report that as a pass
    const missing = () => bots.filter(b => log.lastIndexOf(`${b.name} left the game`) > log.lastIndexOf(`${b.name} joined the game`)).map(b => b.name);
    for (let t = 0; t < 45 && missing().length; t++) await sleep(1000); // a crashed bot gets restarted by Mindcraft
    const gone = missing();
    if (gone.length) { console.log(`INVALID ${test}: ${gone.join(' ')} disconnected`); cleanup(); process.exit(2); }
    results[test] = {};
    for (const tag of OLD ? ['old', 'new'] : ['new']) {
        const mine = deaths.filter(x => x.name.startsWith(tag));
        results[test][tag] = { deaths: mine.length, how: mine.map(x => `${x.name} ${x.how}`) };
    }
    console.log(test, JSON.stringify(results[test]));
};
const reset = kit => {
    cmd('kill @e[type=!player]');
    bots.forEach(b => {
        cmd(`clear ${b.name}`);
        cmd(`effect clear ${b.name}`);
        cmd(`tp ${b.name} ${b.home_pos[0] + 0.5} ${b.home_pos[1] + 1} ${b.home_pos[2] + 0.5}`);
        if (HEALTH) cmd(`attribute ${b.name} minecraft:max_health base set ${HEALTH}`);
        cmd(`effect give ${b.name} instant_health 1 10`);
        cmd(`effect give ${b.name} saturation 1 10`);
        for (const k of kit) cmd(`give ${b.name} ${k}`);
    });
};

const HEAD = 'head:{id:"minecraft:leather_helmet",count:1}'; // keeps undead from burning in daylight
const BOW = 'mainhand:{id:"minecraft:bow",count:1}';
const MOBS = {
    creeper: [['creeper', 0, 9, '']],
    ambush: [['creeper', 0, 4, '']], // noticed late, while busy with something else: both times it killed the base helper
    skeleton: [['skeleton', 0, 10, `{equipment:{${BOW},${HEAD}}}`]],
    pack: [['zombie', 0, 8, `{equipment:{${HEAD}}}`], ['zombie', 3, 8, `{equipment:{${HEAD}}}`], ['skeleton', -3, 10, `{equipment:{${BOW},${HEAD}}}`]],
};
for (const test of ONLY.filter(t => MOBS[t])) {
    const from = log.length;
    for (let round = 0; round < 3; round++) {
        cmd('gamerule doDaylightCycle false');
        cmd('time set 6000');
        reset(KIT);
        await sleep(6000);
        for (const b of bots) for (const [mob, dx, dz, nbt] of MOBS[test])
            cmd(`execute at ${b.name} positioned ~${dx} ~ ~${dz} positioned over motion_blocking_no_leaves run summon ${mob} ~ ~ ~${nbt && " " + nbt}`);
        await sleep(30000);
    }
    await score(test, from);
}
if (ONLY.includes('drown')) {
    // flooded room with a roof; the only air is a hole in the far corner
    const from = log.length;
    for (let round = 0; round < 3; round++) {
        reset([]);
        await sleep(1500);
        bots.forEach(b => {
            const [x, , z] = b.home_pos, y = b.tag === 'new' && OLD ? 170 : 150;
            cmd(`fill ${x - 4} ${y} ${z - 4} ${x + 4} ${y + 5} ${z + 4} obsidian`);
            cmd(`fill ${x - 3} ${y + 1} ${z - 3} ${x + 3} ${y + 3} ${z + 3} water`);
            cmd(`fill ${x + 3} ${y + 4} ${z + 3} ${x + 3} ${y + 5} ${z + 3} air`);
            cmd(`tp ${b.name} ${x - 2.5} ${y + 1} ${z - 2.5}`);
        });
        await sleep(35000);
    }
    await score('drown', from);
}
if (ONLY.includes('night')) {
    const from = log.length;
    cmd('gamerule doDaylightCycle true');
    reset([]);
    cmd('time set 12300');
    await sleep((23900 - 12300) / 20 * 1000);
    await score('night', from);
}
console.log('RESULT ' + JSON.stringify(results));
fs.writeFileSync(path.join(dir, 'server-full.log'), log);
cleanup();
await sleep(4000);
process.exit(0);
