// Turns the people of a town (people.js) into a data pack: villagers without a will of their own who are walked along
// checked paths by the game's clock. The server runs it alone, no model and no bot is needed once it is in.
import fs from 'fs';
import path from 'path';
import { HOME, WORK, WATCH } from './people.js';

const STEP = 0.36, num = v => String(+v.toFixed(3)), q = s => JSON.stringify(String(s)), turn = (a, b) => num(Math.atan2(-(b.x - a.x), b.z - a.z) * 180 / Math.PI);
// what work looks and sounds like, close by: [sound, particle line]
const BUSY = {
    1: ['block.anvil.use', 'crit ^ ^1 ^0.9 0.15 0.1 0.15 0.1 6'], 2: ['block.furnace.fire_crackle', 'flame ^ ^0.6 ^0.8 0.12 0.1 0.12 0.01 4'], 3: ['block.brewing_stand.brew', 'splash ^ ^1.1 ^0.9 0.15 0.05 0.15 0.1 8'],
    4: ['item.book.page_turn', 'enchant ^ ^1.4 ^0.7 0.2 0.2 0.2 0.4 6'], 5: ['ui.loom.take_result', null], 6: ['block.barrel.open', null], 7: ['block.wood.hit', 'crit ^ ^1 ^0.8 0.15 0.05 0.15 0.05 3'], 8: ['item.crop.plant', 'happy_villager ^ ^0.9 ^0.9 0.2 0.1 0.2 0 4'],
};

// `words` = one entry per person: { name, job, look, tool, hello, work, free, story, gossip, small: { home, work, out }, sells: [[item, price]] }
export async function writePack(dir, ns, plan, words, { news = [], type = 'plains' } = {}) {
    const { people, spots, houses, walk, fare } = plan, { nodes, land } = walk, files = new Map(), put = (name, lines) => files.set(`${name}.mcfunction`, lines.join('\n') + '\n'), O = `${ns}.`, s = k => `@s ${O}${k}`, speeds = [], doors = new Map(), used = new Set(people.flatMap(p => p.day.flatMap(d => d.go.map(g => g[0]))));
    const speed = (h, v) => { const L = Math.hypot(h, v), key = `${num(h / L * STEP)} ${num(v / L * STEP)}`; let i = speeds.indexOf(key); if (i < 0) i = speeds.push(key) - 1; return i; };
    const door = ([x, y, z]) => { const k = `${x} ${y} ${z}`; if (!doors.has(k)) { const b = land.Block.fromStateId(land.at(x, y, z), 0), p = b.getProperties(), low = p.half === 'upper' ? y - 1 : y, txt = open => `${b.name}[${Object.entries({ ...p, ...(p.half && { half: 'lower' }), open }).map(([a, c]) => `${a}=${c}`).join(',')}]`; doors.set(k, { id: doors.size, at: `${x} ${low} ${z}`, name: b.name, txt, stays: p.open === true || p.open === 'true' }); } return doors.get(k); };
    // the lines of one way there; a door opens when somebody sets out for it and closes behind him
    const way = (cells, base) => {
        const c = walk.legs(cells), out = [];
        let last = 0;
        for (let i = 0; i < c.length - 1; i++) {
            const a = c[i], b = c[i + 1], h = Math.hypot(b.x - a.x, b.z - a.z), v = b.y - a.y, L = Math.hypot(h, v), at = `execute if score ${s('n')} matches ${base + i} run`;
            if (b.door && !door(b.door).stays) out.push(`${at} function ${ns}:d/${door(b.door).id}o`);
            if (c[i - 1]?.door && !door(c[i - 1].door).stays) out.push(`${at} function ${ns}:d/${door(c[i - 1].door).id}c`);
            if (i === c.length - 2 && a.door && !door(a.door).stays) out.push(`${at} schedule function ${ns}:d/${door(a.door).id}c 12t`);
            let r = h > 0.01 ? turn(a, b) : null;
            if (r === null && !a.climb && !b.climb) r = last; // up a step
            else if (r === null) { const q2 = nodes[cells[0]] && land.at(Math.floor(a.x), Math.floor(Math.min(a.y, b.y) + 0.01), Math.floor(a.z)), f = q2 ? land.Block.fromStateId(q2, 0).getProperties().facing : null; r = { north: 0, south: 180, west: -90, east: 90 }[f] ?? last; } // up a ladder with the face to it
            last = r;
            out.push(`${at} return run function ${ns}:n {x:${num(a.x)},y:${num(a.y)},z:${num(a.z)},r:${r},t:${Math.max(1, Math.round(L / STEP))},c:${speed(h, Math.abs(v) < 0.15 ? 0 : v)}}`);
        }
        return out;
    };

    // ---- ways: out of every house, over the streets, from room to room
    const lost = [];
    for (const sp of spots) if (sp.house && used.has(sp.id)) { const p = houses.get(sp.house).reach.path(sp.cell); if (!p) { lost.push(sp.id); continue; } put(`p/${sp.id}`, [...way(p, 0), ...way([...p].reverse(), 1000), `function ${ns}:leg`]); }
    const roads = new Map(), rooms = new Map(), pair = (m, a, b) => { if (a === b) return; const [k, l] = a < b ? [a, b] : [b, a]; if (!m.has(k)) m.set(k, new Set()); m.get(k).add(l); };
    for (const p of people) { const mine = [...new Set(p.day.flatMap(d => d.go.map(g => g[0])))].map(i => spots[i]); for (const a of mine) for (const b of mine) { if (a.house && a.house === b.house) pair(rooms, a.id, b.id); else pair(roads, a.gate, b.gate); } }
    for (const [a, ends] of roads) { const f = walk.flood(a, { fare, until: ends }); for (const b of ends) { const p = f.path(b); if (!p) { lost.push(`${a}-${b}`); continue; } put(`s/${b}_${a}`, [...way(p, 0), `function ${ns}:leg`]); put(`s/${a}_${b}`, [...way([...p].reverse(), 0), `function ${ns}:leg`]); } }
    for (const [a, ends] of rooms) { const h = houses.get(spots[a].house), cells = [...ends].map(e => spots[e].cell), f = walk.flood(spots[a].cell, { fare: (n, i) => (h.reach.dist[i] < Infinity ? 1 : Infinity), until: cells }); for (const b of ends) { const p = f.path(spots[b].cell); if (!p) { lost.push(`${a}-${b}`); continue; } put(`i/${b}_${a}`, [...way(p, 0), `function ${ns}:leg`]); put(`i/${a}_${b}`, [...way([...p].reverse(), 0), `function ${ns}:leg`]); } }
    for (const d of doors.values()) { // only if that door is still there, and not in the face of the next one
        put(`d/${d.id}o`, [`execute if block ${d.at} ${d.name}[open=false] run playsound ${/iron/.test(d.name) ? 'block.iron_door.open' : /gate/.test(d.name) ? 'block.fence_gate.open' : 'block.wooden_door.open'} block @a[distance=..12] ${d.at} 0.4`, `execute if block ${d.at} ${d.name}[open=false] run setblock ${d.at} ${d.txt(true)}`]);
        put(`d/${d.id}c`, [`execute positioned ${d.at} align xyz positioned ~0.5 ~ ~0.5 if entity @e[type=villager,tag=${ns}_walk,distance=..0.8] run return run schedule function ${ns}:d/${d.id}c 20t`, `execute if block ${d.at} ${d.name}[open=true] run setblock ${d.at} ${d.txt(false)}`]);
    }

    // ---- places: how somebody stands, sits or lies there
    for (const sp of spots) if (used.has(sp.id)) {
        const n = nodes[sp.cell], lines = [];
        if (sp.bed) lines.push(`item replace entity @s weapon.mainhand with air`, `tp @s ${sp.bed[0] + 0.5} ${sp.bed[1] + 0.6} ${sp.bed[2] + 0.5} ${sp.yaw} 0`, `execute if block ${sp.bed.join(' ')} #minecraft:beds run data merge entity @s {sleeping_pos:[I;${sp.bed.join(',')}]}`, `execute if entity @s[tag=${ns}_mum] run data merge entity @s {Offers:{Recipes:[]}}`, `tag @s add ${ns}_asleep`);
        else if (sp.seat) lines.push(`tp @s ${sp.seat[0] + 0.5} ${num(sp.seat[1] - 0.2)} ${sp.seat[2] + 0.5} ${sp.yaw} 0`);
        else lines.push(`tp @s ${n.x + 0.5} ${num(n.h)} ${n.z + 0.5} ${sp.yaw} ${sp.pitch || 0}`);
        lines.push(`scoreboard players set ${s('k')} ${sp.bed ? 0 : sp.talk ? 9 : sp.craft || 0}`);
        put(`a/${sp.id}`, lines);
    }

    // ---- everybody's own page: the day, what he says, how he comes into the world
    const speak = (p, t) => `tellraw @a[tag=${ns}_asks] [{text:${q(p.words.name)},bold:true},{text:${q(`, ${p.words.job}: `)},color:"gray"},{text:${q(t)}}]`;
    const bubble = t => `summon text_display ~ ~2.3 ~ {Tags:["folk","${ns}","${ns}_b","${ns}_bn"],text:{text:${q(t)}},billboard:"center",line_width:150,view_range:0.25f,transformation:{left_rotation:[0f,0f,0f,1f],right_rotation:[0f,0f,0f,1f],scale:[0.7f,0.7f,0.7f],translation:[0f,0.35f,0f]}}`;
    people.forEach((p, i) => {
        const w = p.words = words[i], id = p.id, home = nodes[p.house.gate], who = [];
        p.day.forEach((d, k) => who.push(`execute if score #day ${O}x matches ${d.from}..${d.to} run scoreboard players set ${s('q')} ${k}`));
        who.push(`execute if score ${s('q')} = ${s('p')} if score ${s('w')} matches 1.. run return run function ${ns}:stay`, `execute unless score ${s('q')} = ${s('p')} run function ${ns}:h/${id}`, `scoreboard players operation ${s('p')} = ${s('q')}`, `execute store result score ${s('r')} run random value 1..1000`);
        p.day.forEach((d, k) => { const sum = d.go.reduce((a, g) => a + g[1], 0); let at = 0; d.go.forEach(([sp, w2, stay], n) => { const from = Math.round(at / sum * 1000) + 1; at += w2; const to = n === d.go.length - 1 ? 1000 : Math.round(at / sum * 1000); who.push(`execute if score ${s('q')} matches ${k} if score ${s('r')} matches ${from}..${to} run return run function ${ns}:to {s:${sp},g:${spots[sp].gate},h:${spots[sp].house},w:"${stay[0]}..${stay[1]}"}`); }); });
        put(`w/${id}`, who);
        put(`h/${id}`, p.day.flatMap((d, k) => [`execute if score ${s('q')} matches ${k} run scoreboard players set ${s('v')} ${d.does}`, `execute if score ${s('q')} matches ${k} run item replace entity @s weapon.mainhand with ${d.does === WORK && w.tool ? w.tool : d.does === WATCH ? 'lantern' : d.does === 3 ? 'bread' : d.does === 4 && p.late ? 'honey_bottle' : 'air'}`]));
        put(`t/${id}`, [`scoreboard players add ${s('y')} 1`, `execute if score ${s('y')} matches 5.. run scoreboard players set ${s('y')} 2`, `execute if score ${s('y')} matches 1 run return run ${speak(p, w.hello)}`, `execute if score ${s('y')} matches 2 if score ${s('v')} matches ${p.role === 'watch' ? WATCH : WORK} run return run ${speak(p, w.work)}`, `execute if score ${s('y')} matches 2 run return run ${speak(p, w.free)}`, `execute if score ${s('y')} matches 3 run return run ${speak(p, w.story)}`, speak(p, w.gossip)]);
        const own = [[HOME, w.small.home], [WORK, w.small.work], [WATCH, w.small.work]], rumor = Array.from({ length: Math.min(2, news.length) }, (_, n) => news[(id * 2 + n) % news.length]);
        put(`b/${id}`, [`execute store result score ${s('r')} run random value 1..4`, ...rumor.map((t, n) => `execute if score ${s('r')} matches ${n + 1} unless score ${s('v')} matches ${HOME} run return run ${bubble(t)}`), ...own.map(([v, t]) => `execute if score ${s('v')} matches ${v} run return run ${bubble(t)}`), bubble(w.small.out)]);
        const places = [...new Set(p.day.flatMap(d => d.go.map(g => spots[g[0]].gate)))].map(g => nodes[g]), far = [places.reduce((a, b) => (a.x < b.x ? a : b)), places.reduce((a, b) => (a.x > b.x ? a : b)), places.reduce((a, b) => (a.z < b.z ? a : b)), places.reduce((a, b) => (a.z > b.z ? a : b))];
        const offers = (w.sells || []).map(([item, price]) => `{buy:{id:"minecraft:emerald",count:${price}},sell:{id:"minecraft:${item}",count:${price > 1 ? 1 : 2}},maxUses:999999,rewardExp:0b}`);
        // missing three times in a row, with somebody near enough to all his places: otherwise he may just be in a chunk that sleeps
        put(`m/${id}`, [`execute as @e[type=villager,tag=${ns}_${id}] unless score ${s('g')} = #${id} ${O}g run function ${ns}:bye`, `execute if entity @e[type=villager,tag=${ns}_${id},limit=1] run return run scoreboard players set #${id} ${O}n 0`, ...new Set(far.map(n => `execute positioned ${n.x} ${n.y} ${n.z} unless entity @a[distance=..140] run return run scoreboard players set #${id} ${O}n 0`)), `scoreboard players add #${id} ${O}n 1`, `execute if score #${id} ${O}n matches 3.. run function ${ns}:c/${id}`]);
        put(`c/${id}`, [`execute as @e[type=villager,tag=${ns}_${id}] unless score ${s('g')} = #${id} ${O}g run function ${ns}:bye`, `execute if entity @e[type=villager,tag=${ns}_${id},limit=1] run return 0`,
            `scoreboard players add #${id} ${O}g 1`,
            `summon villager ${home.x + 0.5} ${num(home.h)} ${home.z + 0.5} {Tags:["folk","${ns}","${ns}_${id}","${ns}_z${i % 10}","${ns}_new"${p.role === 'child' ? `,"${ns}_kid"` : ''}${offers.length ? '' : `,"${ns}_mum"`}],NoAI:1b,Invulnerable:1b,PersistenceRequired:1b,Silent:1b,CanPickUpLoot:0b,CustomName:{text:${q(w.name)}},VillagerData:{type:"minecraft:${type}",profession:"minecraft:${p.role === 'child' ? 'none' : w.look || 'none'}",level:${2 + (id % 3)}},Offers:{Recipes:[${offers.join(',')}]}${p.role === 'child' ? ',Age:-2000000000' : ''},active_effects:[{id:"minecraft:resistance",amplifier:4b,duration:-1,show_particles:0b,show_icon:0b}],drop_chances:{mainhand:0f}}`,
            `execute as @e[type=villager,tag=${ns}_new] run function ${ns}:born {i:${id}}`]);
    });

    // ---- what is the same for all
    const M = `${ns}:m`, keep = (k, from) => `execute store result storage ${M} ${k} int 1 run scoreboard players get ${s(from)}`, beat = Array.from({ length: 10 }, (_, z) => `execute if score #z ${O}x matches ${z * 4} as @e[type=villager,tag=${ns}_z${z}] at @s run function ${ns}:idle`), objectives = 'x t c n l a b ga gb ha hb w p q r v k h i g u y yaw seen'.split(' ');
    put('load', [...objectives.map(o => `scoreboard objectives add ${O}${o} dummy`), `scoreboard players set #3 ${O}x 3`, `scoreboard players set #4 ${O}x 4`, `scoreboard players set #10 ${O}x 10`, `scoreboard players set #40 ${O}x 40`, `scoreboard players add #t ${O}x 0`]);
    put('tick', [`scoreboard players add #t ${O}x 1`, `execute if score #t ${O}x matches 120.. run scoreboard players set #t ${O}x 0`, `execute store result score #day ${O}x run time query daytime`, `execute store result score #now ${O}x run time query gametime`,
        ...['m', 'z', 'y'].flatMap((v, i) => [`scoreboard players operation #${v} ${O}x = #t ${O}x`, `scoreboard players operation #${v} ${O}x %= #${[3, 40, 10][i]} ${O}x`]),
        ...[0, 1, 2].map(g => `execute if score #m ${O}x matches ${g} as @e[type=villager,tag=${ns}_w${g}] at @s run function ${ns}:step`), ...beat,
        `execute if score #y ${O}x matches 1 as @a[gamemode=!spectator] at @s as @e[type=villager,tag=${ns},tag=!${ns}_asleep,distance=..4.5] at @s run function ${ns}:near`,
        `execute if score #y ${O}x matches 3 as @e[type=text_display,tag=${ns}_b] run function ${ns}:fade`, `scoreboard players operation #q ${O}x = #t ${O}x`, `scoreboard players operation #q ${O}x %= #4 ${O}x`, `execute if score #q ${O}x matches 2 run function ${ns}:heal`]);
    // somebody who is missing comes back, one look at a time
    put('heal', [`scoreboard players add #c ${O}x 1`, `execute if score #c ${O}x matches ${people.length}.. run scoreboard players set #c ${O}x 0`, ...people.map(p => `execute if score #c ${O}x matches ${p.id} run return run function ${ns}:m/${p.id}`)]);
    put('move_in', people.flatMap(p => [`scoreboard players add #${p.id} ${O}g 1`, `function ${ns}:c/${p.id}`]));
    put('leave', [`execute as @e[type=villager,tag=${ns}] run function ${ns}:bye`, `kill @e[type=text_display,tag=${ns}]`]);
    put('bye', ['execute on passengers run kill @s', 'execute at @s run tp @s ~ ~-400 ~', 'execute at @p run tp @s ~ ~-400 ~', 'kill @s']); // nobody sees him fall, and a body only goes away where a player is near
    put('born', [`tag @s remove ${ns}_new`, `$scoreboard players set ${s('i')} $(i)`, `$scoreboard players operation ${s('g')} = #$(i) ${O}g`, `scoreboard players set ${s('a')} -1`, `scoreboard players set ${s('p')} -1`, `scoreboard players set ${s('y')} 0`, `scoreboard players set ${s('h')} 0`, `scoreboard players set ${s('u')} 0`, `scoreboard players operation ${s('seen')} = #now ${O}x`, `execute at @s run function ${ns}:idle`]);
    put('idle', [`scoreboard players operation #gap ${O}x = #now ${O}x`, `scoreboard players operation #gap ${O}x -= ${s('seen')}`, `scoreboard players operation ${s('seen')} = #now ${O}x`, `execute if score #gap ${O}x matches 41.. if entity @s[tag=${ns}_mum] run data merge entity @s {Offers:{Recipes:[]}}`, `execute if score #gap ${O}x matches 200.. run function ${ns}:lost`, `execute if entity @s[tag=${ns}_walk] run return 0`, `execute if entity @s[tag=${ns}_up,tag=!${ns}_asleep] run function ${ns}:upped`, `scoreboard players remove ${s('w')} 40`, keep('i', 'i'), `function ${ns}:w_ with storage ${M}`]);
    // he was out of sight for a while: then he is simply where he belongs by now
    put('real', [`$execute unless score ${s('g')} = #$(i) ${O}g run return run function ${ns}:bye`]); // somebody else took his place while he was away
    put('lost', [keep('i', 'i'), `function ${ns}:real with storage ${M}`, `execute if entity @s[tag=${ns}_asleep] run function ${ns}:wake`, ...['walk', 'w0', 'w1', 'w2'].map(t => `tag @s remove ${ns}_${t}`), `scoreboard players set ${s('a')} -1`, `scoreboard players set ${s('p')} -1`]);
    put('wake', [`tag @s remove ${ns}_asleep`, `tag @s add ${ns}_up`, 'execute at @s run tp @s ~ ~1 ~', ...['x', 'y', 'z'].map((k, i) => `execute store result storage ${M} ${k} int 1 run data get entity @s Pos[${i}]`), `function ${ns}:up with storage ${M}`]);
    // the game's own getting up can pull him back to the bed, far from players a good while later: so he takes his place once more after it
    put('upped', [`execute unless data entity @s sleeping_pos run tag @s remove ${ns}_up`, `execute unless score ${s('a')} matches -1 run function ${ns}:back`]);
    put('up', [`$execute if entity @s[tag=${ns}_mum] run return run data merge entity @s {sleeping_pos:[I;$(x),$(y),$(z)],Offers:{Recipes:[]}}`, '$data merge entity @s {sleeping_pos:[I;$(x),$(y),$(z)]}']); // in a bed that is not there the game itself gets him up; taking the bed away leaves him lying for good
    put('to', [`$scoreboard players set ${s('b')} $(s)`, `$scoreboard players set ${s('gb')} $(g)`, `$scoreboard players set ${s('hb')} $(h)`, `$execute store result score ${s('w')} run random value $(w)`, `execute if score ${s('a')} matches -1 run return run function ${ns}:here`, `execute if score ${s('a')} = ${s('b')} run return run function ${ns}:stay`, `execute if entity @s[tag=${ns}_asleep] run function ${ns}:wake`,
        `tag @s add ${ns}_walk`, `scoreboard players operation #g ${O}x = ${s('i')}`, `scoreboard players operation #g ${O}x %= #3 ${O}x`, ...[0, 1, 2].map(g => `execute if score #g ${O}x matches ${g} run tag @s add ${ns}_w${g}`), `scoreboard players set ${s('n')} -1`, `scoreboard players set ${s('t')} 0`, `scoreboard players set ${s('l')} 0`, `execute if score ${s('ha')} matches 0 run scoreboard players set ${s('l')} 1`, `execute if score ${s('l')} matches 1 if score ${s('ga')} = ${s('gb')} run scoreboard players set ${s('l')} 2`, `execute if score ${s('l')} matches 2 run scoreboard players set ${s('n')} 999`, `execute if score ${s('ha')} = ${s('hb')} unless score ${s('hb')} matches 0 run scoreboard players set ${s('l')} 5`, `execute if score ${s('l')} matches 2 if score ${s('hb')} matches 0 run return run function ${ns}:here`, `function ${ns}:next`]);
    put('next', [`scoreboard players add ${s('n')} 1`, keep('a', 'a'), keep('b', 'b'), `execute if score ${s('l')} matches 1 run ${keep('a', 'ga').slice(8)}`, `execute if score ${s('l')} matches 1 run ${keep('b', 'gb').slice(8)}`, `execute if score ${s('l')} matches 0 run return run function ${ns}:p_ with storage ${M}`, `execute if score ${s('l')} matches 1 run return run function ${ns}:s_ with storage ${M}`, `execute if score ${s('l')} matches 2 run return run function ${ns}:e_ with storage ${M}`, `function ${ns}:i_ with storage ${M}`].map(l => l.replace('run store result storage', 'store result storage')));
    put('leg', [`scoreboard players add ${s('l')} 1`, `scoreboard players set ${s('n')} -1`, `execute if score ${s('l')} matches 1 if score ${s('ga')} = ${s('gb')} run scoreboard players set ${s('l')} 2`, `execute if score ${s('l')} matches 2 run scoreboard players set ${s('n')} 999`, `execute if score ${s('l')} matches 2 if score ${s('hb')} matches 0 run return run function ${ns}:here`, `execute if score ${s('l')} matches 3.. run return run function ${ns}:here`, `function ${ns}:next`]);
    put('here', [...['walk', 'w0', 'w1', 'w2'].map(t => `tag @s remove ${ns}_${t}`), ...[['a', 'b'], ['ga', 'gb'], ['ha', 'hb']].map(([a, b]) => `scoreboard players operation ${s(a)} = ${s(b)}`), keep('a', 'a'), `function ${ns}:a_ with storage ${M}`]);
    for (const [f, t] of [['w_', 'w/$(i)'], ['p_', 'p/$(a)'], ['e_', 'p/$(b)'], ['s_', 's/$(a)_$(b)'], ['i_', 'i/$(a)_$(b)'], ['a_', 'a/$(a)'], ['t_', 't/$(i)'], ['b_', 'b/$(i)']]) put(f, [`$function ${ns}:${t}`]);
    put('n', ['$tp @s $(x) $(y) $(z) $(r) 0', `$scoreboard players set ${s('t')} $(t)`, `$scoreboard players set ${s('c')} $(c)`]);
    put('step', [`execute if score ${s('h')} matches 1.. run return run function ${ns}:wait`, `function ${ns}:step1`, `execute if entity @s[tag=${ns}_kid,tag=${ns}_walk] at @s run function ${ns}:step1`]);
    // somebody who was spoken to on his way stands still, then turns back to where he was going
    put('wait', [`scoreboard players remove ${s('h')} 3`, `execute if score ${s('h')} matches 1.. run return 0`, `execute store result storage ${M} r float 0.01 run scoreboard players get ${s('yaw')}`, `function ${ns}:on with storage ${M}`]);
    put('on', ['$tp @s ~ ~ ~ $(r) 0']);
    put('step1', [`scoreboard players remove ${s('t')} 1`, `execute if score ${s('t')} matches ..-20 run return run function ${ns}:lost`, `execute if score ${s('t')} matches ..0 run return run function ${ns}:next`, ...speeds.map((v, i) => `execute if score ${s('c')} matches ${i} run return run tp @s ^ ^${v.split(' ')[1]} ^${v.split(' ')[0]}`)]);
    // time at a place: look around, do the work, talk to whoever stands there
    put('stay', [`execute if entity @s[tag=${ns}_asleep] run return 0`, 'execute if entity @p[gamemode=!spectator,distance=..4.5] run return 0', `execute store result score ${s('r')} run random value 1..12`, `execute if score ${s('r')} matches 1 run return run tp @s ~ ~ ~ ~40 0`, `execute if score ${s('r')} matches 2 run return run tp @s ~ ~ ~ ~-40 0`, `execute if score ${s('r')} matches 3..4 run return run function ${ns}:back`, `execute if score ${s('k')} matches 1..8 if score ${s('r')} matches 5..10 if entity @a[distance=..16] run return run function ${ns}:busy`, `execute if score ${s('k')} matches 9 if score ${s('r')} matches 5..8 at @s anchored eyes facing entity @e[type=villager,tag=${ns},distance=0.4..3.4,limit=1,sort=nearest] eyes run tp @s ~ ~ ~ ~ ~`, `execute if score ${s('r')} matches 11 unless score #now ${O}x < #hush ${O}x if entity @a[gamemode=!spectator,distance=..14] run function ${ns}:say_`]);
    put('back', [keep('a', 'a'), `function ${ns}:a_ with storage ${M}`]);
    put('busy', [keep('a', 'a'), `function ${ns}:a_ with storage ${M}`, ...Object.entries(BUSY).flatMap(([k, [sound, part]]) => [`execute if score ${s('k')} matches ${k} at @s run playsound ${sound} neutral @a[distance=..12] ~ ~ ~ 0.25 1`, ...(part ? [`execute if score ${s('k')} matches ${k} at @s run particle ${part}`] : [])]), `execute if score ${s('r')} matches 5..7 at @s run tp @s ~ ~ ~ ~ 42`]);
    put('near', [`execute if entity @s[tag=${ns}_mum] if data entity @s Offers.Recipes[0] run data merge entity @s {Offers:{Recipes:[]}}`, `execute unless entity @s[tag=${ns}_walk] anchored eyes facing entity @p[gamemode=!spectator] eyes run tp @s ~ ~ ~ ~ ~`, `execute if score #now ${O}x < #hush ${O}x run return 0`, `execute if score #now ${O}x < ${s('u')} run return 0`, `function ${ns}:say_`]);
    put('say_', [`scoreboard players operation #hush ${O}x = #now ${O}x`, `scoreboard players add #hush ${O}x 70`, `scoreboard players operation ${s('u')} = #now ${O}x`, `scoreboard players add ${s('u')} 900`, `execute on passengers run kill @s`, keep('i', 'i'), `function ${ns}:b_ with storage ${M}`, `ride @e[type=text_display,tag=${ns}_bn,limit=1,sort=nearest] mount @s`, `execute as @e[type=text_display,tag=${ns}_bn] run function ${ns}:fresh`]);
    put('fresh', [`scoreboard players set ${s('t')} 9`, `tag @s remove ${ns}_bn`]);
    put('fade', [`scoreboard players remove ${s('t')} 1`, `execute if score ${s('t')} matches ..0 run kill @s`]);
    // a click: whoever the player looks at answers him
    put('talk', [`advancement revoke @s only ${ns}:talk`, `tag @s add ${ns}_asks`, `scoreboard players set #ray ${O}x 0`, `execute at @s anchored eyes positioned ^ ^ ^0.3 run function ${ns}:ray`, `tag @s remove ${ns}_asks`]);
    put('ray', [`execute positioned ~-0.5 ~-0.5 ~-0.5 if entity @e[type=villager,tag=${ns},dx=0,dy=0,dz=0] run return run execute as @e[type=villager,tag=${ns},dx=0,dy=0,dz=0,limit=1,sort=nearest] at @s run function ${ns}:asked`, `scoreboard players add #ray ${O}x 1`, `execute if score #ray ${O}x matches ..16 positioned ^ ^ ^0.35 run function ${ns}:ray`]);
    put('heed', [`execute if entity @s[tag=${ns}_walk] unless score ${s('h')} matches 1.. store result score ${s('yaw')} run data get entity @s Rotation[0] 100`, `scoreboard players set ${s('h')} 100`, `execute at @s anchored eyes facing entity @p[tag=${ns}_asks] eyes run tp @s ~ ~ ~ ~ ~`]);
    put('asked', [`function ${ns}:heed`, keep('i', 'i'), `function ${ns}:t_ with storage ${M}`]);

    const root = path.join(dir, ns), tag = (n, v) => [`data/minecraft/tags/function/${n}.json`, JSON.stringify({ values: [v] })];
    fs.rmSync(path.join(root, 'data'), { recursive: true, force: true });
    const made = new Set(), todo = [], write = (f, text) => { const at = path.join(root, f), d = path.dirname(at); if (!made.has(d)) { fs.mkdirSync(d, { recursive: true }); made.add(d); } todo.push([at, text]); };
    write('pack.mcmeta', JSON.stringify({ pack: { pack_format: 80, description: `The people of a town (${ns})` } }));
    for (const [f, t] of [tag('load', `${ns}:load`), tag('tick', `${ns}:tick`)]) write(f, t);
    write(`data/${ns}/advancement/talk.json`, JSON.stringify({ criteria: { click: { trigger: 'minecraft:player_interacted_with_entity', conditions: { entity: [{ condition: 'minecraft:entity_properties', entity: 'this', predicate: { type: 'minecraft:villager', nbt: `{Tags:["${ns}"]}` } }] } } }, rewards: { function: `${ns}:talk` } }));
    for (const [f, t] of files) write(`data/${ns}/function/${f}`, t);
    await Promise.all(Array.from({ length: 48 }, async () => { for (let w; (w = todo.pop());) await fs.promises.writeFile(w[0], w[1]); })); // thousands of small files, many at once
    return { files: files.size, lines: [...files.values()].reduce((a, t) => a + t.split('\n').length - 1, 0), doors: doors.size, lost, objectives: objectives.map(o => O + o) };
}
