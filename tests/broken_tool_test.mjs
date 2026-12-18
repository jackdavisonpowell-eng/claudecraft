// A pickaxe that breaks mid-job used to kill the bot: mineflayer-tool found no tool and no chest, then called itself forever
// (frozen process, 4 GB, "JavaScript heap out of memory"; 6 bots on 2026-12-12). Usage: node tests/broken_tool_test.mjs [node_modules dir]
import { spawnSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
const self = fileURLToPath(import.meta.url);
const modules = path.resolve(process.argv[2] || path.join(path.dirname(self), '..', 'mindcraft', 'node_modules'));
if (process.env.CHILD) {
    const { createRequire } = await import('module');
    const require = createRequire(path.join(modules, 'x.js'));
    const registry = require('prismarine-registry')('1.21.6'), Block = require('prismarine-block')(registry), Item = require('prismarine-item')(registry);
    const { Tool } = require('mineflayer-tool/lib/Tool.js');
    const block = Block.fromStateId(registry.blocksByName.iron_ore.defaultState, 0);
    const make = names => {
        const items = names.map(n => new Item(registry.itemsByName[n].id, 1)), slots = [];
        const bot = { inventory: { items: () => items, emptySlotCount: () => 20, slots }, entity: { effects: {} }, getEquipmentDestSlot: () => 36, equip: async i => { slots[36] = i; }, unequip: async () => { slots[36] = null; }, registry };
        return { bot, tool: new Tool(bot) };
    };
    const opts = { requireHarvest: true, getFromChest: true, maxTools: 2 };
    const good = make(['cobblestone', 'stone_pickaxe']);
    await good.tool.equipForBlock(block, opts);
    console.log(good.bot.inventory.slots[36]?.name === 'stone_pickaxe' ? 'PASS picks the pickaxe when it has one' : 'FAIL wrong tool');
    try { await make(['cobblestone', 'wooden_pickaxe']).tool.equipForBlock(block, opts); console.log('FAIL no error'); }
    catch (e) { console.log(`PASS gives up with an error: ${e.message}`); }
    process.exit(0);
}
const r = spawnSync(process.execPath, ['--max-old-space-size=200', self, modules], { env: { ...process.env, CHILD: '1' }, encoding: 'utf8', timeout: 60000 });
console.log(r.stdout.trim());
if (r.status !== 0) console.log(`FAIL process died: ${/heap out of memory/.test(r.stderr) ? 'out of memory' : r.signal || r.stderr.slice(-600)}`);
process.exit(r.status === 0 && !/FAIL/.test(r.stdout) ? 0 : 1);
