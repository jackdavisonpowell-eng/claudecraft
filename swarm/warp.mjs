// Fast-forward for bots: preloaded into the bot process (NODE_OPTIONS=--import) with WARP=<speed>.
// The server runs at 20*speed ticks/s, so mineflayer's physics, dig times and Mindcraft's timeouts must run faster too.
// Timers, Date.now() and performance.now() are warped. `new Date()` stays real, so trace timestamps stay real,
// and globalThis.__real holds the true timers for anything that talks to the outside world (LLM calls).
import { syncBuiltinESMExports } from 'module';
import timers from 'timers';
import { promisify } from 'util';

const speed = Number(process.env.WARP || 1);
if (speed > 1) {
    const real = { setTimeout: globalThis.setTimeout, setInterval: globalThis.setInterval,
        dateNow: Date.now.bind(Date), perfNow: performance.now.bind(performance) };
    globalThis.__real = real;
    const t0 = real.dateNow(), p0 = real.perfNow();

    const scaled = fn => (cb, ms, ...args) => fn(cb, ms > 0 ? ms / speed : ms, ...args);
    globalThis.setTimeout = scaled(real.setTimeout);
    globalThis.setInterval = scaled(real.setInterval);
    globalThis.setTimeout[promisify.custom] = (ms, value) => new Promise(r => real.setTimeout(r, ms / speed, value));
    // socket.io's server takes its heartbeat timers from the 'timers' module: both ends must agree on the clock
    timers.setTimeout = globalThis.setTimeout;
    timers.setInterval = globalThis.setInterval;
    syncBuiltinESMExports();
    Date.now = () => Math.round(t0 + (real.dateNow() - t0) * speed);
    performance.now = () => p0 + (real.perfNow() - p0) * speed;
}
