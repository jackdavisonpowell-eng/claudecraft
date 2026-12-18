// scout and N more in a creative world for a real player, each its own process. Usage: node tools/crew.mjs <world> <port> <N> [stem] [first port of their own]
// In the world's folder: "stop-bot" ends them all, "crew-size" holds how many there should be (written by Claude when somebody wants more or fewer).
import { spawn, execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), MC = path.join(ROOT, 'mindcraft'), [world, port, n, stem = 'scout', mind = '8155'] = process.argv.slice(2), dir = path.join(ROOT, 'swarm/runs', world);
const base = JSON.parse(fs.readFileSync(path.join(MC, 'profiles/haiku.json'), 'utf8')), size = path.join(dir, 'crew-size'), wanted = () => { try { return Math.max(1, Math.min(30, parseInt(fs.readFileSync(size, 'utf8')) || 0)); } catch { return 0; } }, nameOf = i => (i ? `${stem}${i}` : stem), crew = Array.from({ length: wanted() || +n + 1 }, (_, i) => nameOf(i)), bots = new Map(), sleep = ms => new Promise(r => setTimeout(r, ms));
const NO = ['!checkBlueprint', '!checkBlueprintLevel', '!getBlueprint', '!getBlueprintLevel', '!newAction', '!goal', '!startConversation', '!endConversation'];
let ending = false;
function start(name, i) {
    const home = path.join(dir, name), profile = path.join(home, `${name}.json`);
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(profile, JSON.stringify({ ...base, name }, null, 4));
    const out = fs.openSync(path.join(home, 'bot.log'), 'a');
    const bot = spawn(path.join(ROOT, 'runtime/node/node.exe'), ['main.js'], { cwd: MC, windowsHide: true, stdio: ['ignore', out, out], env: { ...process.env, MINECRAFT_PORT: port, MINDSERVER_PORT: String(i ? +mind + 5 + i : +mind), PROFILES: JSON.stringify([profile]),
        SETTINGS_JSON: JSON.stringify({ auto_open_ui: false, boss: 'Claude', minecraft_version: '1.21.6', base_profile: 'creative', reasoning_budget: 160, max_messages: 24, summary_chunk_size: 18, trace_file: path.join(home, 'trace.jsonl'), company: true, quiet_start: true, crew, load_memory: false, blocked_actions: i ? [...NO, '!buildTown'] : NO,
            init_message: `You are ${name}, one of ${crew.length} builders (${crew.join(', ')}) who work for a player in a creative mode world. Nothing has to be gathered. Do what the player asks of you, close to them. When everyone gets the same order, make yours clearly different from what the others will make, and give it a name with your own number in it. Say hello in five words or less, then wait.` }) } });
    bots.set(name, bot);
    bot.on('exit', c => { console.log(`${name} ended ${c}`); if (!ending) bots.delete(name); });
}
setInterval(() => { const f = path.join(dir, 'stop-bot'); if (!fs.existsSync(f)) return; fs.rmSync(f); ending = true; for (const b of bots.values()) try { execFileSync('taskkill', ['/PID', String(b.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ } process.exit(0); }, 1000);

const end = name => { const b = bots.get(name); bots.delete(name); try { execFileSync('taskkill', ['/PID', String(b.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ } };
while (!ending) { // everybody who is missing comes, everybody who is too many goes
    const many = wanted() || +n + 1;
    while (crew.length > many) end(crew.pop());
    while (crew.length < many) crew.push(nameOf(crew.length));
    const i = crew.findIndex(c => !bots.has(c));
    if (i >= 0) start(crew[i], i);
    await sleep(i >= 0 ? 2000 : 1000);
}
