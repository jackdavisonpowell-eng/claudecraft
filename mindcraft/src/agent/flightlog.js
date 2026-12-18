// One trace line per thing that runs (commands and reflexes alike), even when it is cut off or crashes:
// how long it took, what cut it off, what it printed, and what it changed. The bug ledger is built from these.
import { monitorEventLoopDelay } from 'perf_hooks';
import { trace } from '../utils/trace.js';

const invOf = bot => { const c = {}; for (const i of bot.inventory?.items() ?? []) c[i.name] = (c[i.name] || 0) + i.count; return c; };
const look = bot => ({ t: Date.now(), pos: bot.entity?.position?.clone(), hp: Math.round(bot.health ?? 0), food: bot.food ?? 0, inv: invOf(bot) });

export function beginRun(agent) { return look(agent.bot); }

export function endRun(agent, label, start, { output = '', error = null, by = null, timedout = false } = {}) {
    try {
        const now = look(agent.bot), gained = {};
        for (const k of new Set([...Object.keys(start.inv), ...Object.keys(now.inv)])) { const d = (now.inv[k] || 0) - (start.inv[k] || 0); if (d) gained[k] = d; }
        const moved = start.pos && now.pos ? Math.round(start.pos.distanceTo(now.pos)) : null;
        trace('run', { label, ms: now.t - start.t, by, timedout, moved, hp: [start.hp, now.hp], food: [start.food, now.food], gained,
            at: now.pos ? [Math.round(now.pos.x), Math.round(now.pos.y), Math.round(now.pos.z)] : null, night: agent.bot.time ? !agent.bot.time.isDay : null,
            output: String(output || '').slice(-700),
            error: error ? { message: String(error.message || error).slice(0, 300), stack: String(error.stack || '').split('\n').filter(l => /^\s+at /.test(l)).slice(0, 6).map(l => l.trim()) } : null });
    } catch (e) { console.error('flightlog:', e.message); }
}

// Things no action reports: failed path searches, kicks, real crashes, and how busy this process is.
export function startFlightlog(agent) {
    const bot = agent.bot, delay = monitorEventLoopDelay({ resolution: 20 });
    delay.enable();
    trace('boot', { version: process.env.ARENA_VERSION || 'unversioned', pid: process.pid });
    let paths = { n: 0, bad: 0, ms: 0, worst: 0 };
    bot.on('path_update', r => {
        if (r.status === 'partial') return; // still searching; the final answer carries the total time
        paths.n++; paths.ms += r.time || 0; paths.worst = Math.max(paths.worst, r.time || 0);
        if (r.status !== 'noPath' && r.status !== 'timeout') return;
        paths.bad++;
        const g = bot.pathfinder.goal, p = bot.entity.position;
        trace('path', { status: r.status, ms: Math.round(r.time || 0), visited: r.visitedNodes, action: agent.actions.currentActionLabel, goal: g ? `${g.constructor.name} ${[g.x, g.y, g.z].filter(Number.isFinite).join(',')}` : null,
            from: [Math.round(p.x), Math.round(p.y), Math.round(p.z)], on: bot.blockAt(p.offset(0, -0.5, 0))?.name, inBlock: bot.blockAt(p)?.name });
    });
    // Falls: the death line only says where a bot landed. This says where it left the ground, doing what, and what the path had planned.
    let plan = [], ledge = null, edge = null;
    let dug = [];
    bot.on('diggingCompleted', b => { dug = [...dug.slice(-2), { b: `${b.name} ${b.position}`, t: Date.now() }]; });
    bot.on('path_update', r => { plan = r.path ?? []; }); // the path finder takes steps off this same list as it walks
    bot.on('physicsTick', () => {
        const p = bot.entity?.position;
        if (!p) return;
        if (bot.entity.onGround || bot.entity.isInWater || bot.entity.isInLava) {
            if (ledge && ledge.y - p.y > 4) trace('fall', { ...edge, drop: Math.round(ledge.y - p.y), hp: Math.round(bot.health ?? 0), landed: bot.entity.isInWater ? 'water' : bot.entity.isInLava ? 'lava' : 'ground' });
            ledge = p.clone(); edge = null;
        } else if (!ledge || p.y > ledge.y || ledge.distanceTo(p) > 400) ledge = p.clone();
        else if (!edge && ledge.y - p.y > 0.6) {
            const under = ledge.offset(0, -0.5, 0);
            edge = { from: [ledge.x, ledge.y, ledge.z].map(v => +v.toFixed(2)), at: [p.x, p.y, p.z].map(v => +v.toFixed(2)), under: bot.blockAt(under)?.name, action: agent.actions.currentActionLabel,
                keys: ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak'].filter(k => bot.getControlState(k)).join('+'), digging: bot.targetDigBlock ? `${bot.targetDigBlock.name} ${bot.targetDigBlock.position}` : null, held: bot.heldItem?.name, dug: dug.filter(d => Date.now() - d.t < 3000).map(d => `${d.b}, ${Date.now() - d.t} ms ago`),
                hurtMsAgo: bot.lastDamageTime ? Date.now() - bot.lastDamageTime : null, next: plan.slice(0, 4).map(n => `${n.x},${n.y},${n.z}${n.toPlace?.length ? ' put' + n.toPlace.length : ''}${n.toBreak?.length ? ' dig' + n.toBreak.length : ''}${n.parkour ? ' jump' : ''}`) };
        }
    });
    bot.on('death', () => { if (edge) trace('fall', { ...edge, drop: ledge && bot.entity ? Math.round(ledge.y - bot.entity.position.y) : null, landed: 'died' }); edge = ledge = null; });
    bot.on('kicked', reason => trace('kicked', { reason: String(typeof reason === 'string' ? reason : JSON.stringify(reason)).slice(0, 300) }));
    bot.on('end', reason => trace('disconnect', { reason: String(reason).slice(0, 200) }));
    process.on('uncaughtExceptionMonitor', (e, origin) => trace('crash', { origin, message: String(e?.message || e).slice(0, 300), stack: String(e?.stack || '').split('\n').slice(1, 7).map(l => l.trim()), action: agent.actions?.currentActionLabel }));
    process.on('exit', code => trace('exit', { code }));
    setInterval(() => {
        trace('perf', { lagMs: Math.round(delay.percentile(99) / 1e6), worstLagMs: Math.round(delay.max / 1e6), mb: Math.round(process.memoryUsage().rss / 1048576), ping: bot.player?.ping ?? null,
            paths: paths.n, pathsFailed: paths.bad, pathMs: Math.round(paths.ms), worstPathMs: Math.round(paths.worst) });
        delay.reset();
        paths = { n: 0, bad: 0, ms: 0, worst: 0 };
    }, 60000);
}
