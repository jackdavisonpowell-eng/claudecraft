// Walks up to people of a town, clicks them and reads what they say. Usage: node tests/people_talk.mjs <world> <town name> --port N [--n 3]
import fs from 'fs'; import { createRequire } from 'module';
const need = createRequire(new URL('../mindcraft/package.json', import.meta.url)), mineflayer = need('mineflayer'), arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d), [world, town] = process.argv.slice(2), sleep = ms => new Promise(r => setTimeout(r, ms));
const { people } = JSON.parse(fs.readFileSync(`swarm/runs/${world}/people/${town}/people.json`)), con = c => { for (let t = 0; ; t++) try { fs.appendFileSync(`swarm/runs/${world}/console.txt`, c + '\n'); return; } catch (e) { if (t > 60) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); } };
const bot = mineflayer.createBot({ host: '127.0.0.1', port: +arg('--port', 55974), username: 'visitor', auth: 'offline', version: '1.21.6', viewDistance: 10, checkTimeoutInterval: 180000 });
bot.physicsEnabled = false;
await new Promise(r => bot.once('spawn', r));
const text = v => (v == null ? '' : typeof v === 'string' ? v : v.type === 'compound' || v.type ? text(v.value) : v.text !== undefined ? text(v.text) : ''), nameOf = e => text(e.metadata?.[2]);
con('gamemode creative visitor'); con(`tp visitor ${Math.round(people[0].day[0].go[0].at[0])} 130 ${Math.round(people[0].day[0].go[0].at[2])}`); await sleep(5000);
const said = []; bot.on('message', m => { const t = m.toString(); if (/: /.test(t)) said.push(t); }); let window = null; bot._client.on('open_window', w => { window = w; }); let offers = null; bot._client.on('trade_list', t => { offers = t; });
const bubbles = new Map(); bot.on('entitySpawn', e => { if (e.name === 'text_display') setTimeout(() => { const t = JSON.stringify(e.metadata).match(/"text":\{"type":"string","value":"([^"]+)"/)?.[1]; bubbles.set(e.id, { t, on: e.vehicle ? nameOf(e.vehicle) : null, p: e.position.toString() }); }, 400); });
const roles = arg('--who', 'home,vendor,keeper,child,walking').split(',');
for (const role of roles) {
    const pick = () => { const v = Object.values(bot.entities).filter(e => e.name === 'villager' && e.metadata?.[6] !== 2).map(e => ({ e, p: people.find(q => q.words.name === nameOf(e)) })).filter(o => o.p); return role === 'walking' ? null : v.find(o => o.p.role === role && !o.done); };
    let o = pick();
    if (role === 'walking') { const a = new Map(Object.values(bot.entities).filter(e => e.name === 'villager').map(e => [e.id, e.position.clone()])); await sleep(1500); for (const [id, p] of a) { const e = bot.entities[id]; if (e && e.position.distanceTo(p) > 1.5) o = { e, p: people.find(q => q.words.name === nameOf(e)), walks: true }; } }
    if (!o) { console.log(role, 'nobody in sight'); continue; }
    con(`execute at @e[type=villager,tag=folk_${town}_${o.p.id},limit=1] run tp visitor ^0.6 ^ ^1.6`); await sleep(o.walks ? 500 : 1500);
    said.length = 0; window = offers = null;
    const before = o.e.position.clone();
    for (let k = 0; k < (o.walks ? 1 : 4); k++) { bot.lookAt(o.e.position.offset(0, 1.5, 0), true); await sleep(250); await bot._client.write('use_entity', { target: o.e.id, mouse: 0, hand: 0, sneaking: false }); await sleep(700); if (bot.currentWindow) bot.closeWindow(bot.currentWindow); }
    const d = bot.entity.position.minus(o.e.position), yaw = Math.round(((-Math.atan2(d.x, d.z) * 180 / Math.PI) + 360) % 360), his = Math.round(((180 - o.e.yaw * 180 / Math.PI) + 720) % 360);
    console.log(`\n${role}: ${o.p.words.name}, ${o.p.words.job}. Faces me: should be ${yaw}, is ${his}. Trade window: ${window ? `yes, ${offers?.trades?.length ?? '?'} offers` : 'no'}. Damage off: health ${o.e.metadata?.[9]}`);
    for (const s of said) console.log('   ' + s);
    if (o.walks) { const stood = o.e.position.clone(); await sleep(1500); const still = o.e.position.distanceTo(stood); await sleep(9000); console.log(`   stopped while talking: moved ${before.distanceTo(stood).toFixed(1)} then ${still.toFixed(1)}; went on afterwards: ${o.e.position.distanceTo(stood).toFixed(1)} blocks`); }
    if (role === 'home') { for (let k = 0; k < 5; k++) { bot.attack(o.e); await sleep(300); } await sleep(1500); console.log(`   hit five times in creative: ${bot.entities[o.e.id] ? `still there, health ${o.e.metadata?.[9]}` : 'GONE'}`); }
}
console.log('\nbubbles seen:', [...bubbles.values()].slice(0, 8)); bot.quit(); setTimeout(() => process.exit(0), 400);
