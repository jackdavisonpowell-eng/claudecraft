// A copy of a piece of the world, so a town can be planned, checked and pictured without standing in it.
import fs from 'fs';
import Vec3 from 'vec3';
import prismarineBlock from 'prismarine-block';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const LOW = 40, TALL = 279; // up to 318, one below the top of the world

export class Land {
    constructor(registry, x0, z0, size, ids = null, biomes = {}, low = LOW) {
        ids ||= new Uint16Array(size * size * (TALL + LOW - low));
        Object.assign(this, { registry, x0, z0, size, ids, biomes, low, tall: ids.length / (size * size) }); // copies from before were only 170 high
        this.Block = prismarineBlock(registry);
        this.names = registry.blocksByStateId;
    }
    at(x, y, z) { const a = x - this.x0, b = z - this.z0, c = y - this.low; return a < 0 || b < 0 || c < 0 || a >= this.size || b >= this.size || c >= this.tall ? 0 : this.ids[(a * this.size + b) * this.tall + c]; }
    name(x, y, z) { const id = this.at(x, y, z); if (!id) return null; const n = this.names[id].name; return /(^|_)air$/.test(n) ? null : n; }
    biome(x, y, z) { return this.biomes[`${x >> 4},${z >> 4}`] || 'plains'; }

    // `goTo(x, z)` brings the bot there; it has to see size/2 blocks in every direction
    // `cave` = { low, x0, z0, size, roof: [height of the rock above every column, 0 = solid], top }: what lies above is left out, so a hall under a mountain looks like open land
    static async read(bot, x0, z0, size, goTo, cave = null) {
        const low = cave?.low ?? LOW, land = new Land(bot.registry, x0, z0, size, null, {}, low), tall = land.tall, lid = (x, z) => { if (!cave) return 999; const a = x - cave.x0, b = z - cave.z0; return (a >= 0 && b >= 0 && a < cave.size && b < cave.size && cave.roof[a * cave.size + b]) || cave.top; }, p = new Vec3(0, 0, 0), done = new Set(), all = [];
        for (let x = x0 >> 4; x <= (x0 + size - 1) >> 4; x++) for (let z = z0 >> 4; z <= (z0 + size - 1) >> 4; z++) all.push([x, z]);
        // a copy of every chunk as soon as it is in sight; a big piece of land is seen from several places
        const copy = () => {
            for (const [x, z] of all) {
                if (done.has(`${x},${z}`) || !bot.world.getColumn(x, z)) continue;
                done.add(`${x},${z}`);
                for (let a = Math.max(0, x * 16 - x0); a < Math.min(size, x * 16 + 16 - x0); a++) for (let b = Math.max(0, z * 16 - z0); b < Math.min(size, z * 16 + 16 - z0); b++) for (let c = 0, most = Math.min(tall, lid(x0 + a, z0 + b) - low); c < most; c++) { p.x = x0 + a; p.y = low + c; p.z = z0 + b; land.ids[(a * size + b) * tall + c] = bot.world.getBlockStateId(p) || 0; }
                const b = bot.blockAt(new Vec3(x * 16 + 8, 80, z * 16 + 8)); land.biomes[`${x},${z}`] = bot.registry.biomes[b?.biome?.id]?.name || b?.biome?.name || 'plains';
            }
        };
        const n = Math.ceil(size / 224), part = size / n;
        for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) {
            const mx = x0 + part * (i + 0.5), mz = z0 + part * (k + 0.5), near = all.filter(([x, z]) => Math.abs(x * 16 + 8 - mx) <= part / 2 + 8 && Math.abs(z * 16 + 8 - mz) <= part / 2 + 8);
            await goTo(Math.floor(mx), Math.floor(mz));
            for (let t = 0; t < 600; t++) { copy(); if (near.every(([x, z]) => done.has(`${x},${z}`))) break; await sleep(200); }
        }
        if (done.size < all.length) throw new Error(`${all.length - done.size} chunks never loaded around ${x0}, ${z0}`);
        return land;
    }
    save(file) { fs.writeFileSync(`${file}.bin`, Buffer.from(this.ids.buffer)); fs.writeFileSync(`${file}.json`, JSON.stringify({ x0: this.x0, z0: this.z0, size: this.size, low: this.low, biomes: this.biomes })); }
    static load(registry, file) { const j = JSON.parse(fs.readFileSync(`${file}.json`, 'utf8')), b = fs.readFileSync(`${file}.bin`); return new Land(registry, j.x0, j.z0, j.size, new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), j.biomes, j.low ?? LOW); }

    // what can be seen from outside, with planned work laid over it, for tools/shot.py
    picture(file, work = []) {
        const { size, x0, z0 } = this, over = new Map(), palette = new Map(), blocks = [];
        for (const w of work) over.set(`${w.pos.x},${w.pos.y},${w.pos.z}`, w);
        const kinds = new Map();
        const kind = id => { if (!kinds.has(id)) { const b = this.Block.fromStateId(id, 0); kinds.set(id, { full: !b.transparent && b.boundingBox === 'block' && b.shapes.length === 1 && JSON.stringify(b.shapes[0]) === '[0,0,0,1,1,1]', props: { name: b.name, ...b.getProperties() } }); } return kinds.get(id); };
        const get = (x, y, z) => {
            const w = over.size && over.get(`${x},${y},${z}`);
            if (w) { if (w.block === 'air') return null; const b = this.registry.blocksByName[w.block]; return { key: JSON.stringify([w.block, w.facing, w.half, w.axis, w.open]), full: !!b && b.boundingBox === 'block' && !b.transparent && !/stairs|slab|wall$|fence|door|pane|bars|chest|lantern|carpet|bed$|campfire|anvil|lectern|farmland|path$/.test(w.block), props: { name: w.block, facing: w.facing, half: /slab$/.test(w.block) ? undefined : w.half, type: /slab$/.test(w.block) ? w.half || 'bottom' : undefined, axis: w.axis, open: w.open } }; }
            const id = this.at(x, y, z);
            if (!id) return null;
            const k = kind(id);
            return /(^|_)air$/.test(k.props.name) ? null : { key: id, ...k };
        };
        for (let a = 0; a < size; a++) for (let b = 0; b < size; b++) {
            let deep = 0; // a few blocks into the ground is enough
            for (let y = this.low + this.tall - 1; y > this.low && deep < 7; y--) {
                const x = x0 + a, z = z0 + b, c = get(x, y, z);
                if (!c) continue;
                if (/^(grass_block|dirt|stone|sand|gravel|deepslate|sandstone|andesite|granite|diorite)$/.test(c.props.name)) deep++;
                if ([[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]].every(([i, j, k]) => get(x + i, y + j, z + k)?.full)) continue;
                if (!palette.has(c.key)) palette.set(c.key, { n: palette.size, ...c.props });
                blocks.push([a, y, b, palette.get(c.key).n]);
            }
        }
        fs.writeFileSync(file, JSON.stringify({ w: size, d: size, palette: [...palette.values()], blocks }));
        return blocks.length;
    }
}
