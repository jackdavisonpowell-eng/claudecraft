// Turn the village houses inside your own Minecraft server jar into reference drawings for the architect prompt.
// Output: mindcraft/blueprints/*.txt (not in git: they are Mojang's, so each install extracts its own copy).
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nbt = createRequire(path.join(ROOT, 'mindcraft', 'package.json'))('prismarine-nbt');
const versions = path.join(ROOT, 'server', 'versions');
const jar = fs.readdirSync(versions).map(v => path.join(versions, v, `server-${v}.jar`)).find(fs.existsSync);
const tmp = path.join(ROOT, 'server', 'structures'), out = path.join(ROOT, 'mindcraft', 'blueprints');
fs.mkdirSync(tmp, { recursive: true });
fs.mkdirSync(out, { recursive: true });
execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-xf', jar, '-C', tmp, 'data/minecraft/structure/village']);

const CHARS = 'WLPSCGDTBFHKMNQRUVXYZabcdefghijklmnopqrstuvwxyz0123456789@#%&*+';
let n = 0;
for (const biome of ['plains', 'taiga', 'savanna', 'snowy']) {
    const dir = path.join(tmp, 'data/minecraft/structure/village', biome, 'houses');
    for (const file of fs.readdirSync(dir).filter(f => !/farm/.test(f) && /(small|medium|big|shepherds?|fletcher|masons?|cartographer|armorer|library|butcher|tannery|temple).*\.nbt$/.test(f))) {
        const s = nbt.simplify((await nbt.parse(fs.readFileSync(path.join(dir, file)))).parsed);
        const [w, h, l] = s.size;
        if (w > 15 || l > 15 || h > 14 || !s.palette) continue;
        const floors = Array.from({ length: h }, () => Array.from({ length: l }, () => Array(w).fill('.')));
        const palette = {}, seen = {};
        for (const b of s.blocks) {
            const p = s.palette[b.state];
            let name = p.Name.replace('minecraft:', ''), props = p.Properties || {};
            if (name === 'jigsaw') { const m = (b.nbt?.final_state || 'air').match(/(?:minecraft:)?([a-z_]+)/); name = m[1]; props = {}; }
            if (name === 'structure_void' || name === 'grass_block' || name === 'dirt') continue;
            const [x, y, z] = b.pos;
            if (name === 'air') { floors[y][z][x] = '_'; continue; }
            const entry = { block: name };
            if (/stairs|door|bed$|ladder|wall_torch/.test(name) && props.facing) entry.facing = props.facing;
            if (/stairs|slab/.test(name) && (props.half === 'top' || props.type === 'top')) entry.half = 'top';
            if (props.axis && props.axis !== 'y') entry.axis = props.axis;
            const id = JSON.stringify(entry);
            if (!seen[id]) { seen[id] = CHARS[Object.keys(seen).length] || '?'; palette[seen[id]] = entry; }
            floors[y][z][x] = seen[id];
        }
        // Not a drawing the model could hand back: the ground plan plus what you see from the front and the side.
        const solid = c => c && c !== '.' && c !== '_';
        const ground = floors.findIndex(f => f.flat().some(c => palette[c] && /_door$/.test(palette[c].block)));
        if (ground < 0) continue;
        const front = [], side = [];
        for (let y = h - 1; y >= ground - 1 && y >= 0; y--) {
            front.push(Array.from({ length: w }, (_, x) => { for (let z = l - 1; z >= 0; z--) if (solid(floors[y][z][x])) return floors[y][z][x]; return '.'; }).join(' '));
            side.push(Array.from({ length: l }, (_, z) => { for (let x = w - 1; x >= 0; x--) if (solid(floors[y][z][x])) return floors[y][z][x]; return '.'; }).join(' '));
        }
        const trim = rows => rows.filter(r => /[^. ]/.test(r)).join('\n');
        const shown = new Set([...floors[ground].flat(), ...front.join('').replace(/ /g, ''), ...side.join('').replace(/ /g, '')]);
        const legend = Object.entries(palette).filter(([ch]) => shown.has(ch)).map(([ch, p]) => `${ch} ${p.block}`).join(', ');
        const name = `${biome}_${file.replace('.nbt', '')}`.replace(`${biome}_${biome}`, biome);
        fs.writeFileSync(path.join(out, `${name}.txt`), `HOUSE: ${name.replace(/_\d+$/, '').replace(/_/g, ' ')}, ${w} by ${l}, ${h} tall\nBlocks: ${legend}\nPlan at door height\n${trim(floors[ground].map(r => r.join(' ').replace(/_/g, '.')))}\nSeen from the south\n${trim(front)}\nSeen from the east\n${trim(side)}\n`);
        n++;
    }
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`${n} reference houses in ${out}`);
