// Proves the light show in a real world: three sizes stand inside a closed stone shell; at night the lamps change pattern frame after frame, by day every lamp goes dark and stays
// dark, at night it starts again. A spectator mineflayer player reads the lamps block by block. Prints the clock period it measured and the server's time per tick.
// Usage: runtime/node/node.exe tests/machine_lightshow_test.mjs   (starts and closes the world "arcadetest" on port 55976; ATTACH=1 uses one that is already up)
import { openWorld, sleep, Vec3 } from './machine_kit.mjs';
import { lightshow } from '../mindcraft/src/agent/building/machines/lightshow.js';

const k = openWorld(), Y = 150, Z = 300;
let bot;
const shows = [[{ width: 12, height: 6, id: 'ta' }, 300], [{ width: 4, height: 2, id: 'tb' }, 340], [{ width: 32, height: 16, id: 'tc' }, 380]];
const read = (m, X) => { const { x0, y0, z, w, h } = m.ports.wall; const out = []; for (let v = 0; v < h; v++) for (let u = 0; u < w; u++) { const b = bot.blockAt(new Vec3(X + x0 + u, Y + y0 + v, Z + z)); out.push(!b ? '?' : b.name === 'redstone_lamp' ? '.' : b.name === 'sea_lantern' ? 'a' : b.name === 'glowstone' ? 'b' : b.name === 'pearlescent_froglight' ? 'c' : b.name === 'verdant_froglight' ? 'd' : '#'); } return out.join(''); };
async function nightSamples(m, X, n) { const sig = []; for (let i = 0; i < n; i++) { await k.sprint(16); await sleep(120); sig.push(read(m, X)); } return sig; }

try {
    await k.start();
    bot = await k.bot('watcher', 'spectator');
    await k.send('gamerule commandBlockOutput false', 'time set 14000');                              // the world owner does this, the machine does not
    const built = [];
    for (const [opts, X] of shows) {
        const m = lightshow(opts), [w, h, d] = m.size;
        console.log(`-- ${opts.width}x${opts.height}: size ${w}x${h}x${d}, ${m.cells.length} blocks, ${m.ports.commands} commands per pulse, ${m.ports.frames} frames`);
        k.check(m.cells.every(c => c.x >= 0 && c.y >= 0 && c.z >= 0 && c.x < w && c.y < h && c.z < d), `${opts.width}x${opts.height}: every block lies inside the size box`);
        await k.send(`forceload add ${X - 8} ${Z - 8} ${X + w + 8} ${Z + d + 8}`); await sleep(2500);
        await k.send(`fill ${X - 3} ${Y - 3} ${Z - 3} ${X + w + 3} ${Y + h + 3} ${Z + d + 3} air`); await sleep(500);
        await k.place(m, X, Y, Z); await k.shell(m, X, Y, Z);
        built.push([m, X]);
    }
    await k.send(`tp watcher ${300 + 8} ${Y + 14} ${Z + 3}`); await sleep(3000);
    const obj = await k.ask('scoreboard objectives list');
    k.check(shows.every(([o]) => obj.includes(`ls${o.id}`)), 'the scoreboard objectives exist after placing');
    for (const [m, X] of built) {
        const tag = `${m.ports.wall.w}x${m.ports.wall.h}`;
        await k.send(`tp watcher ${X + m.ports.wall.w / 2} ${Y + m.ports.wall.h + 4} ${Z + 6}`); await sleep(2500);
        await k.send('time set 14000');
        const night = await nightSamples(m, X, 40), distinct = new Set(night);
        const kinds = new Set(night.join('').replace(/[.]/g, '').split('')), lit = night.map(s => s.replace(/\./g, '').length);
        k.check(distinct.size >= 8, `${tag} night: ${distinct.size} different pictures in 40 frames (lit lamps ${Math.min(...lit)} to ${Math.max(...lit)}, glow kinds ${[...kinds].join('')})`);
        k.check(!night.some(s => s.includes('?')) && !night.some(s => s.includes('#')), `${tag} night: every cell of the lamp wall is a lamp or a glow block`);
        if (m.ports.wall.w === 12) {
            const f0 = await k.score('#f', m.ports.obj); await k.sprint(160); const f1 = await k.score('#f', m.ports.obj);
            const d = ((f1 - f0) % m.ports.frames + m.ports.frames) % m.ports.frames;
            k.check(d >= 5 && d <= 40, `${tag} clock: ${d} frames in 160 ticks, one every ${(160 / d).toFixed(1)} ticks (the rule: not faster than 4)`);
        }
        await k.send('time set 2500'); await k.sprint(40); await sleep(150);
        const day = []; for (let i = 0; i < 12; i++) { await k.sprint(16); await sleep(100); day.push(read(m, X)); }
        k.check(day.every(s => /^\.+$/.test(s)), `${tag} day: all ${day[0].length} lamps dark in 12 samples over 192 ticks`);
        await k.send('time set 14000'); const again = await nightSamples(m, X, 10);
        k.check(again.some(s => /[^.]/.test(s)), `${tag} night again: it lights up by itself once more`);
    }
    await k.sprint(40);
    console.log((await k.ask('tick query', 900)).split('\n').filter(l => /Average|tick rate/i.test(l)).join(' | ').slice(0, 300));
} catch (e) { console.log('ERROR', e.stack || e.message); k.fails++; }
finally { await k.close(); }
