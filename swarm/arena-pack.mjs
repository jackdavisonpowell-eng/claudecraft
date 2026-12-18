// Datapack for a shared solo world: gives every bot its own start, and gives human visitors a follow camera.
// In game: /trigger leader   /trigger bot set 7   /trigger free
import fs from 'fs';
import path from 'path';

export function writeArenaPack(worldDir, botName, count) {
    const pack = path.join(worldDir, 'world', 'datapacks', 'arena');
    const fn = path.join(pack, 'data', 'arena', 'function'), tags = path.join(pack, 'data', 'minecraft', 'tags', 'function');
    fs.mkdirSync(fn, { recursive: true });
    fs.mkdirSync(tags, { recursive: true });
    const write = (name, lines) => fs.writeFileSync(path.join(fn, `${name}.mcfunction`), lines.join('\n') + '\n');
    fs.writeFileSync(path.join(pack, 'pack.mcmeta'), JSON.stringify({ pack: { pack_format: 80, description: 'solo arena' } }));
    fs.writeFileSync(path.join(tags, 'load.json'), JSON.stringify({ values: ['arena:load'] }));
    fs.writeFileSync(path.join(tags, 'tick.json'), JSON.stringify({ values: ['arena:tick'] }));
    write('load', [
        'scoreboard objectives add leader trigger', 'scoreboard objectives add bot trigger', 'scoreboard objectives add free trigger',
        'scoreboard objectives add watching dummy', 'scoreboard objectives add ladder dummy "MILESTONES"', 'scoreboard objectives setdisplay sidebar ladder',
        'gamerule sendCommandFeedback false', 'gamerule spectatorsGenerateChunks false', 'schedule function arena:camera 2s replace',
    ]);
    // starts sit ~750 blocks apart on a ring, so bots don't share trees, animals or caves
    const radius = Math.max(800, Math.round(750 * count / (2 * Math.PI)));
    const place = [];
    for (let b = 1; b <= count; b++) {
        const a = 2 * Math.PI * b / count;
        place.push(`execute as @a[name=${botName}_${b},tag=!racer] run function arena:place_${b}`);
        write(`place_${b}`, ['tag @s add racer', `spreadplayers ${Math.round(radius * Math.cos(a))} ${Math.round(radius * Math.sin(a))} 0 100 false @s`,
            // ocean: the spread above fails and the bot is still at spawn, so try wider and closer in
            ...[[1, 400], [0.7, 300], [0.45, 250]].map(([k, r]) => `execute at @s if entity @s[x=-60,y=-64,z=-60,dx=120,dy=400,dz=120] run spreadplayers ${Math.round(k * radius * Math.cos(a))} ${Math.round(k * radius * Math.sin(a))} 0 ${r} false @s`),
            'execute at @s run spawnpoint @s ~ ~ ~']);
        write(`cam_${b}`, [`execute at @a[name=${botName}_${b},limit=1] run tp @s ~ ~ ~`, `spectate @a[name=${botName}_${b},limit=1] @s`]);
    }
    write('cam_leader', ['execute at @a[tag=leader,limit=1] run tp @s ~ ~ ~', 'spectate @a[tag=leader,limit=1] @s']);
    write('welcome', ['tag @s add seen', 'gamemode spectator @s', 'scoreboard players set @s watching -1',
        'tellraw @s {"text":"Following the leader. /trigger free = fly around, /trigger leader = back to the leader, /trigger bot set 7 = watch bot 7","bold":true}',
        'function arena:cam_leader']);
    write('tick', [...place,
        'execute as @a[tag=!racer,tag=!seen] run function arena:welcome',
        'scoreboard players enable @a[tag=seen] leader', 'scoreboard players enable @a[tag=seen] bot', 'scoreboard players enable @a[tag=seen] free',
        'execute as @a[tag=seen,scores={leader=1..}] run function arena:pick_leader',
        'execute as @a[tag=seen,scores={bot=1..}] run function arena:pick_bot',
        'execute as @a[tag=seen,scores={free=1..}] run function arena:pick_free',
    ]);
    write('pick_leader', ['scoreboard players set @s leader 0', 'scoreboard players set @s watching -1', 'function arena:cam_leader']);
    write('pick_bot', ['scoreboard players operation @s watching = @s bot', 'scoreboard players set @s bot 0', 'spectate',
        ...Array.from({ length: count }, (_, i) => `execute if score @s watching matches ${i + 1} run function arena:cam_${i + 1}`)]);
    write('pick_free', ['scoreboard players set @s free 0', 'scoreboard players set @s watching 0', 'spectate']);
    // every 2 s: catch up after a death, a portal or a new leader
    write('camera', ['execute as @a[tag=seen,scores={watching=-1}] at @s unless entity @a[tag=leader,distance=..8] run function arena:cam_leader',
        ...Array.from({ length: count }, (_, i) => `execute as @a[tag=seen,scores={watching=${i + 1}}] at @s unless entity @a[name=${botName}_${i + 1},distance=..8] run function arena:cam_${i + 1}`),
        'schedule function arena:camera 2s replace']);
}
