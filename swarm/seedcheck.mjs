// Find a playable seed before a run: generate a throwaway world, drop a probe bot at spawn,
// read the biome and count animals nearby. Rejects swamps, jungles, oceans and animal-free spawns
// (run 3 lost its game to a mangrove swamp with no animals within 300 blocks).
// Usage: node swarm/seedcheck.mjs [tries=6] [--seed N]   prints the first good seed (or checks one seed)
import { spawn, execSync } from 'child_process';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(ROOT, 'mindcraft', 'package.json'));
const mineflayer = require('mineflayer');

const JAVA = path.join(ROOT, 'runtime', 'java', 'bin', 'java.exe');
const JAR = path.join(ROOT, 'server', 'server.jar');
const PORT = 55930;
const BAD_BIOME = /swamp|jungle|ocean|river|beach|desert|badlands|ice|frozen|snowy|mushroom|stony_peaks|jagged/;
const ANIMALS = new Set(['cow', 'sheep', 'pig', 'chicken']);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function probe(seed) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seedcheck-'));
    fs.writeFileSync(path.join(dir, 'eula.txt'), 'eula=true\n');
    fs.writeFileSync(path.join(dir, 'server.properties'), [
        'server-ip=127.0.0.1', `server-port=${PORT}`, 'online-mode=false', 'enforce-secure-profile=false',
        `level-seed=${seed}`, 'view-distance=6', 'simulation-distance=6', 'spawn-protection=0',
    ].join('\n') + '\n');
    const server = spawn(JAVA, ['-Xmx1G', '-jar', JAR, 'nogui'], { cwd: dir, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let ready = false;
    server.stdout.on('data', d => { if (String(d).includes('Done (')) ready = true; });
    for (let t = 0; t < 120 && !ready; t++) await sleep(1000);

    const result = await new Promise((resolve) => {
        const bot = mineflayer.createBot({ host: '127.0.0.1', port: PORT, username: 'seedprobe', version: '1.21.6' });
        const done = r => { try { bot.quit(); } catch { /* gone */ } resolve(r); };
        bot.once('spawn', async () => {
            await sleep(6000); // let chunks and their animals load
            const b = bot.blockAt(bot.entity.position)?.biome;
            const biome = b?.name || bot.registry.biomes[b?.id]?.name || 'unknown';
            const animals = Object.values(bot.entities).filter(e => ANIMALS.has(e.name)).length;
            const water = bot.findBlocks({ matching: b => b.name === 'water', maxDistance: 16, count: 200 }).length;
            done({ biome, animals, water });
        });
        bot.on('error', e => done({ error: e.message }));
        setTimeout(() => done({ error: 'probe timed out' }), 90000);
    });

    try { execSync(`taskkill /T /F /PID ${server.pid}`, { stdio: 'ignore' }); } catch { /* gone */ }
    await sleep(2000);
    fs.rmSync(dir, { recursive: true, force: true });
    return result;
}

const args = process.argv.slice(2);
const fixed = args.includes('--seed') ? args[args.indexOf('--seed') + 1] : null;
const tries = fixed ? 1 : Number(args.find(a => /^\d+$/.test(a)) || 6);
for (let t = 1; t <= tries; t++) {
    const seed = fixed ?? String(Math.floor(Math.random() * 2 ** 48));
    const r = await probe(seed);
    const ok = !r.error && r.biome !== 'unknown' && !BAD_BIOME.test(r.biome) && r.animals >= 4 && r.water < 60;
    console.log(`seed ${seed}: ${r.error ?? `${r.biome}, ${r.animals} animals, ${r.water} water blocks nearby`} -> ${ok ? 'GOOD' : 'reject'}`);
    if (ok) { console.log(`GOOD_SEED=${seed}`); process.exit(0); }
}
console.log('no good seed found');
process.exit(1);
