// A real survival world with two of them in it: a stand-in for the human player, who is off to beat the Ender Dragon, and
// his helper, who looks after the base. The player's chat is written by the model from what is going on in the game.
// Usage: node swarm/companion.mjs <world> [--port 55961] [--helper scout] [--player Alex] [--hours 3] [--resume] [--x X --z Z]
// The world has to be running: node swarm/world.mjs <world> --port 55961 --survival. A file "stop-companion" in its folder ends this.
import { spawn, execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), MC = path.join(ROOT, 'mindcraft');
const { io } = createRequire(path.join(MC, 'package.json'))('socket.io-client');
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const world = process.argv[2], HELPER = arg('--helper', 'scout'), PLAYER = arg('--player', 'Alex'), PORT = String(arg('--port', 55961)), resume = process.argv.includes('--resume');
const dir = path.join(ROOT, 'swarm/runs', world), server = () => fs.readFileSync(path.join(dir, 'server.log'), 'utf8');
const con = c => fs.appendFileSync(path.join(dir, 'console.txt'), c + '\n'), sleep = ms => new Promise(r => setTimeout(r, ms));
const note = t => { const l = `${new Date().toLocaleTimeString('en-US')} ${t}`; console.log(l); fs.appendFileSync(path.join(dir, 'story.txt'), l + '\n'); };
const base = JSON.parse(fs.readFileSync(path.join(MC, 'profiles/qwen4.json'), 'utf8'));
const seat = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/seats.json'), 'utf8')).find(s => s.name === arg('--seat', 'maximus')) || { url: base.model.url, model: base.model.model };
const GOAL = fs.readFileSync(path.join(ROOT, 'swarm/launch.mjs'), 'utf8').match(/const GOAL = ([\s\S]*?);\n/)[1].split('\n').map(l => l.trim().replace(/^'|' \+$|'$/g, '')).join('');
const bots = [];
function start(name, mind, model, settings) {
    const mem = path.join(MC, 'bots', name);
    if (fs.existsSync(mem) && !resume) fs.renameSync(mem, `${mem}.${Date.now()}`);
    const home = path.join(dir, name), profile = path.join(home, `${name}.json`);
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(profile, JSON.stringify({ ...base, model, name }, null, 4));
    const out = fs.openSync(path.join(home, 'bot.log'), resume ? 'a' : 'w');
    bots.push(spawn(path.join(ROOT, 'runtime/node/node.exe'), ['main.js'], { cwd: MC, windowsHide: true, stdio: ['ignore', out, out], env: { ...process.env, MINECRAFT_PORT: PORT, MINDSERVER_PORT: String(mind), PROFILES: JSON.stringify([profile]),
        SETTINGS_JSON: JSON.stringify({ auto_open_ui: false, minecraft_version: '1.21.6', base_profile: 'survival', reasoning_budget: 160, max_messages: 24, summary_chunk_size: 18, trace_file: path.join(home, 'trace.jsonl'), ...settings }) } }));
}
const NO = ['!checkBlueprint', '!checkBlueprintLevel', '!getBlueprint', '!getBlueprintLevel', '!newAction'];
start(HELPER, 8153, base.model, { company: true, blocked_actions: [...NO, '!goal', '!buildTown'], init_message: `You are ${HELPER}, a friend and helper who plays survival together with ${PLAYER}. Do what ${PLAYER} asks. Say hello in one short sentence, then wait.` });
start(PLAYER, 8154, { ...base.model, url: seat.url, model: seat.model }, { only_chat_with: ['admin'], chat_ingame: false, narrate_behavior: false, blocked_actions: [...NO, '!inventory', '!stats', '!designBuilding', '!build', '!keepBase'], init_message: GOAL });
const end = () => { for (const b of bots) try { execFileSync('taskkill', ['/PID', String(b.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ } process.exit(0); };
process.on('SIGINT', end); process.on('SIGTERM', end);
const began = server().length;
for (let t = 0; t < 120 && !(server().slice(began).includes(`${HELPER} joined`) && server().slice(began).includes(`${PLAYER} joined`)); t++) await sleep(1000);
if (!resume) con(`execute at ${PLAYER} run tp ${HELPER} ~1 ~ ~1`);
await sleep(15000);
const socket = io('http://localhost:8153');
await sleep(1500);
fs.appendFileSync(path.join(dir, 'story.txt'), ''); // a copied world has none yet, and reading it ended everything after a quarter of an hour
const said = [];
function say(message) {
    note(`<${PLAYER}> ${message}`);
    said.push(message);
    con(`tellraw @a ${JSON.stringify({ text: `<${PLAYER}> ${message}` })}`);
}
async function write(state) {
    const system = `You are ${PLAYER}, a human playing Minecraft survival with a friend, ${HELPER}, who looks after the base while you go for the Ender Dragon. Write your next chat message to ${HELPER}, the way people type in game chat: short, casual, one thing at a time. ` +
        'It can be a wish for the base, a question, something you need from them, or a remark about what you are doing. Only talk about things that fit the state of the game you are given. Do not repeat what you said before. Answer with the message only.';
    const r = await fetch(`${seat.url}/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: seat.model, max_tokens: 1500, temperature: 0.9, messages: [{ role: 'system', content: system }, { role: 'user', content: state }] }) });
    const text = (await r.json()).choices?.[0]?.message?.content || '';
    return text.replace(/<think>[\s\S]*<\/think>/, '').trim().replace(/^["']|["']$/g, '').split('\n')[0].slice(0, 220);
}
if (!resume) say(arg('--say', `hey ${HELPER}! i'm heading out to beat the ender dragon. can you build us a base around here and just keep making it better till i tell you to do something else?`));
let seen = server().length, next = Date.now() + 15 * 60000;
const until = Date.now() + Number(arg('--hours', 3)) * 3600000;
while (Date.now() < until && !fs.existsSync(path.join(dir, 'stop-companion'))) {
    await sleep(4000);
    const lines = path.join(dir, 'say.txt'); // something to ask by hand
    if (fs.existsSync(lines)) { const t = fs.readFileSync(lines, 'utf8').trim(); fs.rmSync(lines); if (t) say(t); }
    const text = server(), fresh = text.slice(seen);
    seen = text.length;
    for (const l of fresh.split('\n')) {
        const m = l.match(/INFO\]: (.*)/)?.[1] || '';
        if (new RegExp(`^<${HELPER}>|^(${HELPER}|${PLAYER}) (?!has the following|moved)`).test(m)) note(m.trim());
    }
    if (Date.now() < next) continue;
    next = Date.now() + (12 + Math.random() * 10) * 60000;
    con(`data get entity ${PLAYER} Pos`); con(`data get entity ${PLAYER} Inventory`);
    await sleep(2500);
    const data = server().slice(seen), pos = data.match(/entity data: \[([-\d.]+)d, ([-\d.]+)d, ([-\d.]+)d\]/)?.slice(1).map(Math.round).join(' '), bag = [...data.matchAll(/id: "minecraft:(\w+)"[^}]*?count: (\d+)|count: (\d+)[^}]*?id: "minecraft:(\w+)"/g)].map(m => `${m[2] || m[3]} ${m[1] || m[4]}`).join(', ');
    const chat = fs.readFileSync(path.join(dir, 'story.txt'), 'utf8').trim().split('\n').slice(-14).join('\n');
    try { const m = await write(`You are at ${pos}. You carry: ${bag || 'nothing'}.\nThe last things that happened:\n${chat}`); if (m) say(m); } catch (e) { note(`(no message: ${e.message})`); }
}
try { fs.rmSync(path.join(dir, 'stop-companion')); } catch { /* time was up */ }
end();
