// Flight recorder for the arena board: what the bot has right now (state.json), and what it had when it died (trace 'death').
import fs from 'fs';
import path from 'path';
import settings from './settings.js';
import { trace } from '../utils/trace.js';

function snapshot(agent) {
    const bot = agent.bot, p = bot.entity?.position;
    if (!p) return null;
    const inv = {};
    for (const i of bot.inventory.items()) inv[i.name] = (inv[i.name] || 0) + i.count;
    return {
        t: Date.now(), hp: Math.round(bot.health ?? 0), food: bot.food ?? 0, pos: [Math.round(p.x), Math.round(p.y), Math.round(p.z)],
        dim: String(bot.game?.dimension ?? '').replace('minecraft:', ''), night: bot.time ? bot.time.timeOfDay > 13000 && bot.time.timeOfDay < 23000 : null,
        armor: [5, 6, 7, 8].map(s => bot.inventory.slots[s]?.name).filter(Boolean), held: bot.heldItem?.name ?? null,
        inv, action: agent.actions?.currentActionLabel || '',
    };
}

export function startBlackbox(agent) {
    if (!settings.trace_file) return;
    const file = path.join(path.dirname(settings.trace_file), 'state.json');
    let alive = null, n = 0;
    setInterval(() => {
        try {
            const s = snapshot(agent);
            if (!s) return;
            if (s.hp > 0) alive = s;
            if (n++ % 3 === 0) { fs.writeFileSync(file + '.tmp', JSON.stringify(s)); fs.renameSync(file + '.tmp', file); }
        } catch { /* the board may be reading the file */ }
    }, 1000);
    agent.bot.on('messagestr', (message, _, json) => {
        if (json?.translate?.startsWith('death') && message.startsWith(agent.name + ' ')) trace('death', { cause: message.slice(agent.name.length).trim(), before: alive });
    });
}
