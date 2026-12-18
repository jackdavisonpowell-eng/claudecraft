import minecraftData from 'minecraft-data';
import settings from '../agent/settings.js';
import { createBot } from 'mineflayer';
import prismarine_items from 'prismarine-item';
import pf from 'mineflayer-pathfinder';
import { plugin as pvp } from 'mineflayer-pvp';
import { plugin as collectblock } from 'mineflayer-collectblock';
import { plugin as autoEat } from 'mineflayer-auto-eat';
import plugin from 'mineflayer-armor-manager';
const armorManager = plugin;
let mc_version = settings.minecraft_version;
let mcdata = null;
let Item = null;

/**
 * @typedef {string} ItemName
 * @typedef {string} BlockName
*/

export const WOOD_TYPES = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry'];
export const MATCHING_WOOD_BLOCKS = [
    'log',
    'planks',
    'sign',
    'boat',
    'fence_gate',
    'door',
    'fence',
    'slab',
    'stairs',
    'button',
    'pressure_plate',
    'trapdoor'
]
export const WOOL_COLORS = [
    'white',
    'orange',
    'magenta',
    'light_blue',
    'yellow',
    'lime',
    'pink',
    'gray',
    'light_gray',
    'cyan',
    'purple',
    'blue',
    'brown',
    'green',
    'red',
    'black'
]


// What a bridge or a tower may be made of, the cheapest first. The path finder only knew dirt and cobblestone: in the nether bots with 378
// netherrack in the bag had "no way" over a gap of three blocks.
export const BRIDGE = ['netherrack', 'dirt', 'diorite', 'granite', 'andesite', 'tuff', 'moss_block', 'basalt', 'end_stone', 'cobbled_deepslate', 'cobblestone', 'blackstone'];
const PlainMovements = pf.Movements;
pf.Movements = class Movements extends PlainMovements {
    constructor(bot) {
        super(bot);
        this.scafoldingBlocks = BRIDGE.map(n => bot.registry.itemsByName[n]?.id).filter(id => id !== undefined);
        if (/nether/.test(bot.game?.dimension)) this.blocksCantBreak.add(bot.registry.blocksByName.spawner.id); // bot.dig refuses it there, so no path through it
    }
    // A search that begins in water begins at the surface. In a flooded hole with a low roof that is a spot with the head inside the rock, and
    // from there the way on looked free: scout pushed against that roof for twenty minutes. The roof has to go first.
    getNeighbors(node) {
        const all = super.getNeighbors(node), roof = this.getBlock(node, 0, 1, 0);
        if (!roof.physical || !this.getBlock(node, 0, 0, 0).liquid) return all;
        const dig = [], cost = this.safeOrBreak(roof, dig);
        if (cost > 100) return all.filter(n => n.y < node.y);
        for (const n of all) if (n.y >= node.y && !n.toBreak.some(b => b.x === roof.position.x && b.y === roof.position.y && b.z === roof.position.z)) { n.toBreak.unshift(...dig); n.cost += cost; }
        return all;
    }
};

export function initBot(username) {
    const options = {
        username: username,
        host: settings.host,
        port: settings.port,
        auth: settings.auth,
        version: mc_version,
        checkTimeoutInterval: 60000 * Number(process.env.WARP || 1),  // 60s keep-alive check (default 30s) — reduces disconnects on slow servers
    }
    if (!mc_version || mc_version === "auto") {
        delete options.version;
    }

    const bot = createBot(options);

    // mineflayer plans the whole dig from the first instant: one hop off the ground then makes obsidian take 47 s instead of 9
    bot.once('inject_allowed', () => {
        const dig = bot.dig;
        bot.dig = async (...args) => {
            // By the second morning 11 blaze spawners were gone, all broken by bots, and 746 of 779 blaze hunts found an empty fortress.
            if (args[0]?.name === 'spawner' && /nether/.test(bot.game.dimension)) throw new Error('Not digging this spawner: blazes come out of it, and they are the only source of blaze rods, for you and everyone else. Spawners in the overworld (zombie, skeleton, spider) are fine to break.');
            for (let t = 0; t < 15 && !bot.entity.onGround && !bot.entity.isInWater; t++) await new Promise(r => setTimeout(r, 50));
            // the fall recorder showed most deadly falls start here: mining the very block we stand on, with a cave under it
            const p = args[0]?.position, me = bot.entity.position;
            if (p && p.y === Math.floor(me.y - 0.01) && Math.abs(p.x + 0.5 - me.x) < 0.8 && Math.abs(p.z + 0.5 - me.z) < 0.8 && !bot.entity.isInWater) {
                const held = (x, z) => bot.blockAt(me.clone().set(x, p.y, z))?.boundingBox === 'block' && !(Math.floor(x) === p.x && Math.floor(z) === p.z);
                const edge = [[-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3]].some(([x, z]) => held(me.x + x, me.z + z)); // still standing on a neighbour
                let drop = 1;
                while (drop < 12 && bot.blockAt(p.offset(0, -drop, 0))?.boundingBox !== 'block' && !/water/.test(bot.blockAt(p.offset(0, -drop, 0))?.name)) drop++;
                const lava = [1, 2, 3].some(d => d <= drop && bot.blockAt(p.offset(0, -d, 0))?.name === 'lava');
                if (!edge && (drop > 4 || lava)) throw new Error(`Not digging ${args[0].name} at ${p}: we stand on it, with ${lava ? 'lava' : `a drop of ${drop >= 12 ? 'more than 12' : drop} blocks`} below.`);
            }
            // a dig that can not end is worse than one that is refused: say why, so the bot can do something about it
            const ms = args[0] ? bot.digTime(args[0]) : 0;
            if (ms > 60000) {
                const tired = bot.entity.effects[bot.registry.effectsByName.MiningFatigue?.id];
                throw new Error(`Not digging ${args[0].name}: it would take ${Math.round(ms / 1000)} seconds${tired ? `, because an elder guardian gave you mining fatigue (${Math.max(0, Math.round((tired.until - Date.now()) / 1000))} s left): get away from the ocean monument and wait, or drink milk` : bot.entity.isInWater ? ', because you are in the water: stand on dry ground' : ' with what you hold'}.`);
            }
            return dig(...args);
        };
        // Dying ends every effect, but mineflayer kept them: solo_13 was killed by a guardian, and for two hours after that it waited
        // minutes for each block as if it still had mining fatigue. Only a restart of the program cured it.
        // After a respawn the server only tells what differs from a fresh body, so the "burning" mark of the old one stayed: solo_3 died burning
        // and then spent 12 minutes putting itself out in a pond, over and over, 185 blocks from its gear.
        const freshBody = () => { if (bot.entity?.metadata) { bot.entity.metadata[0] = 0; bot.entity.metadata[1] = 300; } };
        bot.on('respawn', freshBody); bot.on('death', freshBody);
        bot.on('respawn', () => { if (bot.entity) bot.entity.effects = {}; });
        bot.on('death', () => { if (bot.entity) bot.entity.effects = {}; });
        bot.on('entityEffect', (e, effect) => { if (e === bot.entity) effect.until = effect.duration < 0 ? Infinity : Date.now() + effect.duration * 50; });
        bot.on('physicsTick', () => { for (const [id, f] of Object.entries(bot.entity?.effects ?? {})) if (f.until && Date.now() > f.until + 2000) delete bot.entity.effects[id]; });
        // a furnace or chest window that stayed open shifts every slot number, and each equip then died with "invalid operation"
        const equip = bot.equip;
        bot.equip = async (...args) => {
            if (bot.currentWindow) { bot.closeWindow(bot.currentWindow); await new Promise(r => setTimeout(r, 100)); }
            return equip(...args);
        };
        // Since 1.9 a swing only does full damage when the weapon has recovered, and taking another item in hand starts that over.
        // The combat plugin swung up to 2 ticks early, and at once on every new target: against two mobs that was a string of weak hits.
        const SPEED = [[/_sword$/, 1.6], [/^(wooden|stone)_axe$/, 0.8], [/^iron_axe$/, 0.9], [/_axe$/, 1], [/_pickaxe$/, 1.2], [/_shovel$/, 1], [/^trident$/, 1.1], [/^mace$/, 0.6]];
        let recovering = 0, inHand = null;
        bot.on('physicsTick', () => { const held = bot.heldItem?.name ?? ''; if (held !== inHand) { inHand = held; recovering = Date.now(); } });
        const swing = bot.attack;
        bot.attack = (...args) => { recovering = Date.now(); return swing(...args); };
        bot.swingWait = () => { // ms until the next hit does full damage
            const name = bot.heldItem?.name ?? '';
            if (name !== inHand) { inHand = name; recovering = Date.now(); }
            return Math.max(0, 1000 / (SPEED.find(([re]) => re.test(name))?.[1] ?? 4) + 25 - (Date.now() - recovering));
        };
        // Nobody looks an enderman in the eyes by accident: that is what turns it on us, and up close it makes an angry one jump out of reach.
        // Walking uphill or digging does it, so what we tell the server is a look just below them. bot.staring: this time we mean it.
        const write = bot._client.write.bind(bot._client), RAD = Math.PI / 180;
        let told = null;
        const averted = (x, y, z, yaw, pitch) => { // the game's own angles: yaw 0 is south, pitch down is positive
            if (bot.staring || !bot.entity || /bow$|trident|ender_|bucket/.test(bot.heldItem?.name ?? '')) return pitch;
            for (const e of Object.values(bot.entities)) {
                if (e.name !== 'enderman') continue;
                const dx = e.position.x - x, dy = e.position.y + 2.55 - y - 1.62, dz = e.position.z - z, d = Math.hypot(dx, dy, dz);
                if (d > 80 || d < 0.5) continue;
                const cone = Math.acos(Math.max(0, 1 - 0.05 / d)) / RAD + 1, up = -Math.asin(dy / d) / RAD;
                const side = Math.abs(((yaw - Math.atan2(-dx, dz) / RAD) % 360 + 540) % 360 - 180) * Math.cos(up * RAD);
                if (side < cone && Math.abs(pitch - up) < cone) pitch = Math.min(90, up + cone + 2);
            }
            return pitch;
        };
        bot._client.write = (name, data) => {
            if (name === 'look' || name === 'position_look') {
                const p = bot.entity?.position ?? data;
                data = { ...data, pitch: averted(p.x, p.y, p.z, data.yaw, data.pitch) };
                told = { yaw: data.yaw, pitch: data.pitch };
            }
            return write(name, data);
        };
        bot.on('physicsTick', () => { // standing still while one walks into view
            const p = bot.entity?.position;
            if (!told || !p || !(bot.health > 0)) return;
            const pitch = averted(p.x, p.y, p.z, told.yaw, told.pitch);
            if (pitch !== told.pitch) { told.pitch = pitch; write('look', { yaw: told.yaw, pitch, onGround: bot.entity.onGround, flags: { onGround: bot.entity.onGround, hasHorizontalCollision: undefined } }); }
        });
        bot.once('spawn', () => {
            if (!bot.pvp) return;
            const hit = bot.pvp.attemptAttack.bind(bot.pvp);
            bot.pvp.attemptAttack = () => {
                const ticks = Math.ceil(bot.swingWait() / 50);
                if (bot.pvp.target && bot.pvp.wasInRange && ticks > 0) bot.pvp.timeToNextAttack = ticks - 1;
                else hit();
            };
            bot.pvp.meleeAttackRate.min = bot.pvp.meleeAttackRate.max = 0;
        });
        // Crafting, equipping and tossing all click around in the same bag. A reflex tossing dirt in the middle of a craft left
        // the logs in the 2x2 grid, where nothing could use them ("Still missing: nothing, try again" 290 times in one run).
        // So they take turns, and the grid is emptied the way a player does it: by closing the bag.
        let turn = Promise.resolve();
        const inTurn = act => (...args) => {
            const before = turn, run = (async () => {
                await Promise.race([before, new Promise(r => setTimeout(r, 2500))]); // one that hangs must not disarm the bot
                return act(...args);
            })();
            turn = run.catch(() => {});
            return run;
        };
        const gridFull = () => !bot.currentWindow && (bot.inventory.selectedItem || [1, 2, 3, 4].some(s => bot.inventory.slots[s]));
        const emptyGrid = async () => {
            if (!gridFull()) return;
            bot._client.write('close_window', { windowId: 0 });
            bot.inventory.selectedItem = null;
            for (let t = 0; t < 12 && gridFull(); t++) await new Promise(r => setTimeout(r, 50));
            for (const s of [0, 1, 2, 3, 4]) if (bot.inventory.slots[s]) bot.inventory.updateSlot(s, null); // the server says they are not there
        };
        bot.emptyGrid = inTurn(emptyGrid);
        const craft = bot.craft, toss = bot.toss, tossStack = bot.tossStack, wear = bot.equip;
        bot.craft = inTurn(async (...args) => {
            await emptyGrid();
            try { return await craft(...args); }
            catch (err) { await emptyGrid(); throw err; }
        });
        bot.toss = inTurn(toss);
        bot.tossStack = inTurn(tossStack);
        bot.equip = inTurn(async (item, ...rest) => {
            // it may have moved to another slot while we waited for our turn
            if (item?.slot != null && bot.inventory.slots[item.slot]?.type !== item.type) item = bot.inventory.findInventoryItem(item.type) ?? item;
            return wear(item, ...rest);
        });
        // a shield that was never lowered makes the server ignore every bite (34 failed meals in a row at 3 hunger),
        // and two reflexes eating at once cancelled each other
        const consume = bot.consume;
        let meal = null;
        const eat = async () => {
            for (let t = 0; ; t++) {
                const slot = bot.quickBarSlot, type = bot.heldItem?.type, n = bot.heldItem?.count, food = bot.food, hp = bot.health;
                if (bot.usingHeldItem || t) { bot.deactivateItem(); await new Promise(r => setTimeout(r, 120)); }
                let failed = null;
                try { await consume(); } catch (err) { failed = err; }
                await new Promise(r => setTimeout(r, 60));
                if (bot.food > food || (bot.quickBarSlot === slot && (bot.heldItem?.type !== type || bot.heldItem?.count < n))) return;
                if (/full/.test(failed?.message) || t >= 2 || bot.health <= 0 || bot.health < hp - 4 || bot.quickBarSlot !== slot || !bot.heldItem) throw failed ?? new Error('Something interrupted the meal.');
            }
        };
        bot.consume = () => meal ??= eat().finally(() => { meal = null; });
    });

    // Throttle position packets to avoid kicks on Paper/Spigot servers
    // Paper enforces stricter packet rate limits than vanilla, causing ECONNRESET
    // when mineflayer sends position updates faster than 50ms apart
    let lastPositionUpdate = 0;
    let pendingPositionPacket = null;
    const POSITION_THROTTLE_MS = 50;
    const originalWrite = bot._client.write.bind(bot._client);
    bot._client.writeNow = originalWrite; // a look that belongs to the very next block must not be held back, or stairs face anywhere
    bot._client.write = function(name, data) {
        if (name === 'position' || name === 'position_look' || name === 'look') {
            const now = Date.now();
            if (now - lastPositionUpdate < POSITION_THROTTLE_MS) {
                // Queue this packet so the last position update is never lost
                if (!pendingPositionPacket) {
                    pendingPositionPacket = setTimeout(() => {
                        pendingPositionPacket = null;
                        lastPositionUpdate = Date.now();
                        originalWrite(name, data);
                    }, POSITION_THROTTLE_MS - (now - lastPositionUpdate));
                }
                return;
            }
            lastPositionUpdate = now;
            if (pendingPositionPacket) {
                clearTimeout(pendingPositionPacket);
                pendingPositionPacket = null;
            }
        }
        return originalWrite(name, data);
    };

    // Suppress PartialReadError for non-critical packets
    // Paper servers sometimes send packets that node-minecraft-protocol
    // can't fully parse (scoreboard, resource_pack, custom_payload, etc.)
    // These errors crash the bot but the packets aren't needed for gameplay
    const originalEmit = bot._client.emit.bind(bot._client);
    bot._client.emit = function(event, ...args) {
        if (event === 'error' && args[0]) {
            const err = args[0];
            const errStr = err instanceof Error ? err.message : String(err);
            if (errStr.includes('PartialReadError')) {
                console.warn('[mcdata] Suppressed PartialReadError:', errStr.substring(0, 120));
                return true; // Swallow the error
            }
        }
        return originalEmit(event, ...args);
    };

    bot.loadPlugin(pf.pathfinder);
    bot.once('login', () => {
        bot.pathfinder.thinkTimeout = 5000 * Number(process.env.WARP || 1);
        // pathfinder.stop() only sets a flag: a bot that is standing still keeps it and its NEXT walk gets cancelled,
        // and a stuck bot never reaches the path node where it is read. Drop the goal right away instead.
        bot.pathfinder.stop = () => {
            if (bot.pathfinder.goal) bot.pathfinder.setGoal(null);
            setImmediate(() => { if (!bot.pathfinder.goal) bot.emit('path_stop'); }); // mineflayer-pvp waits for this event
        };
    });
    bot.loadPlugin(pvp);
    bot.loadPlugin(collectblock);
    bot.loadPlugin(autoEat);
    bot.loadPlugin(armorManager); // auto equip armor
    bot.once('resourcePack', () => {
        bot.acceptResourcePack();
    });

    bot.once('login', () => {
        mc_version = bot.version;
        mcdata = minecraftData(mc_version);
        Item = prismarine_items(mc_version);
    });

    return bot;
}

export function isHuntable(mob) {
    if (!mob || !mob.name) return false;
    const animals = ['chicken', 'cow', 'llama', 'mooshroom', 'pig', 'rabbit', 'sheep'];
    return animals.includes(mob.name.toLowerCase()) && !mob.metadata[16]; // metadata 16 is not baby
}

// An enderman that is after someone has its mouth open. The server tells (metadata 17), and drops it when it calms down.
export const angered = mob => mob?.name === 'enderman' && mob.metadata?.[17] === true;
// A calm enderman does nothing until it is hit or looked in the eyes: "fight what comes within 3 blocks" started the fights that killed
// bots in full iron. And an angry one jumps away between two hits: it counts as gone only when it has calmed down.
export function isThreat(mob, bot) {
    if (!isHostile(mob)) return false;
    return mob.name !== 'enderman' || angered(mob);
}

export function isHostile(mob) {
    if (!mob || !mob.name) return false;
    return  (mob.type === 'mob' || mob.type === 'hostile') && mob.name !== 'iron_golem' && mob.name !== 'snow_golem';
}

// blocks that don't work with collectBlock, need to be manually collected
export function mustCollectManually(blockName) {
    // all crops (that aren't normal blocks), torches, buttons, levers, redstone,
    const full_names = ['wheat', 'carrots', 'potatoes', 'beetroots', 'nether_wart', 'cocoa', 'sugar_cane', 'kelp', 'short_grass', 'fern', 'tall_grass', 'bamboo',
        'poppy', 'dandelion', 'blue_orchid', 'allium', 'azure_bluet', 'oxeye_daisy', 'cornflower', 'lilac', 'wither_rose', 'lily_of_the_valley', 'wither_rose',
        'lever', 'redstone_wire', 'lantern']
    const partial_names = ['sapling', 'torch', 'button', 'carpet', 'pressure_plate', 'mushroom', 'tulip', 'bush', 'vines', 'fern']
    return full_names.includes(blockName.toLowerCase()) || partial_names.some(partial => blockName.toLowerCase().includes(partial));
}

export function getItemId(itemName) {
    let item = mcdata.itemsByName[itemName];
    if (item) {
        return item.id;
    }
    return null;
}

export function getItemName(itemId) {
    let item = mcdata.items[itemId]
    if (item) {
        return item.name;
    }
    return null;
}

export function getBlockId(blockName) {
    let block = mcdata.blocksByName[blockName];
    if (block) {
        return block.id;
    }
    return null;
}

export function getBlockName(blockId) {
    let block = mcdata.blocks[blockId]
    if (block) {
        return block.name;
    }
    return null;
}

export function getEntityId(entityName) {
    let entity = mcdata.entitiesByName[entityName];
    if (entity) {
        return entity.id;
    }
    return null;
}

export function getAllItems(ignore) {
    if (!ignore) {
        ignore = [];
    }
    let items = []
    for (const itemId in mcdata.items) {
        const item = mcdata.items[itemId];
        if (!ignore.includes(item.name)) {
            items.push(item);
        }
    }
    return items;
}

export function getAllItemIds(ignore) {
    const items = getAllItems(ignore);
    let itemIds = [];
    for (const item of items) {
        itemIds.push(item.id);
    }
    return itemIds;
}

export function getAllBlocks(ignore) {
    if (!ignore) {
        ignore = [];
    }
    let blocks = []
    for (const blockId in mcdata.blocks) {
        const block = mcdata.blocks[blockId];
        if (!ignore.includes(block.name)) {
            blocks.push(block);
        }
    }
    return blocks;
}

export function getAllBlockIds(ignore) {
    const blocks = getAllBlocks(ignore);
    let blockIds = [];
    for (const block of blocks) {
        blockIds.push(block.id);
    }
    return blockIds;
}

export function getAllBiomes() {
    return mcdata.biomes;
}

export function getItemCraftingRecipes(itemName) {
    let itemId = getItemId(itemName);
    if (!mcdata.recipes[itemId]) {
        return null;
    }

    let recipes = [];
    for (let r of mcdata.recipes[itemId]) {
        let recipe = {};
        let ingredients = [];
        if (r.ingredients) {
            ingredients = r.ingredients;
        } else if (r.inShape) {
            ingredients = r.inShape.flat();
        }
        for (let ingredient of ingredients) {
            let ingredientName = getItemName(ingredient);
            if (ingredientName === null) continue;
            if (!recipe[ingredientName])
                recipe[ingredientName] = 0;
            recipe[ingredientName]++;
        }
        recipes.push([
            recipe,
            {craftedCount : r.result.count}
        ]);
    }
    // sort recipes by if their ingredients include common items
    const commonItems = ['oak_planks', 'oak_log', 'coal', 'cobblestone'];
    recipes.sort((a, b) => {
        let commonCountA = Object.keys(a[0]).filter(key => commonItems.includes(key)).reduce((acc, key) => acc + a[0][key], 0);
        let commonCountB = Object.keys(b[0]).filter(key => commonItems.includes(key)).reduce((acc, key) => acc + b[0][key], 0);
        return commonCountB - commonCountA;
    });

    return recipes;
}

export function isSmeltable(itemName) {
    const misc_smeltables = ['beef', 'chicken', 'cod', 'mutton', 'porkchop', 'rabbit', 'salmon', 'tropical_fish', 'potato', 'kelp', 'sand', 'cobblestone', 'clay_ball'];
    return itemName.includes('raw') || itemName.includes('log') || misc_smeltables.includes(itemName);
}

export function getSmeltingFuel(bot) {
    let fuel = bot.inventory.items().find(i => i.name === 'coal' || i.name === 'charcoal') // never blaze rods: solo_3 burned two of its seven for three iron ingots
    if (fuel)
        return fuel;
    // solo_15 burned its last two planks in the nether, and then had no stick for a sword or the next pickaxe: the last log's worth stays
    const WOOD = /log|planks|^(crimson|warped)_stem$/, worth = i => i.count * (i.name.includes('planks') ? 1 : 4);
    const wood = bot.inventory.items().filter(i => WOOD.test(i.name) && !/crimson|warped/.test(i.name)); // nether wood does not burn
    if (bot.inventory.items().filter(i => WOOD.test(i.name)).reduce((n, i) => n + worth(i), 0) > 4 && wood.length)
        return wood.sort((a, b) => worth(a) - worth(b))[0];
    return bot.inventory.items().find(i => i.name === 'coal_block' || i.name === 'lava_bucket');
}

export function getFuelSmeltOutput(fuelName) {
    if (fuelName === 'coal' || fuelName === 'charcoal')
        return 8;
    if (fuelName === 'blaze_rod')
        return 12;
    if (fuelName.includes('log') || fuelName.includes('planks'))
        return 1.5
    if (fuelName === 'coal_block')
        return 80;
    if (fuelName === 'lava_bucket')
        return 100;
    return 0;
}

export function getItemSmeltingIngredient(itemName) {
    return {    
        baked_potato: 'potato',
        steak: 'raw_beef',
        cooked_chicken: 'raw_chicken',
        cooked_cod: 'raw_cod',
        cooked_mutton: 'raw_mutton',
        cooked_porkchop: 'raw_porkchop',
        cooked_rabbit: 'raw_rabbit',
        cooked_salmon: 'raw_salmon',
        dried_kelp: 'kelp',
        iron_ingot: 'raw_iron',
        gold_ingot: 'raw_gold',
        copper_ingot: 'raw_copper',
        glass: 'sand'
    }[itemName];
}

export function getItemBlockSources(itemName) {
    let itemId = getItemId(itemName);
    let sources = [];
    for (let block of getAllBlocks()) {
        if (block.drops.includes(itemId)) {
            sources.push(block.name);
        }
    }
    return sources;
}

export function getItemAnimalSource(itemName) {
    return {    
        raw_beef: 'cow',
        raw_chicken: 'chicken',
        raw_cod: 'cod',
        raw_mutton: 'sheep',
        raw_porkchop: 'pig',
        raw_rabbit: 'rabbit',
        raw_salmon: 'salmon',
        leather: 'cow',
        wool: 'sheep'
    }[itemName];
}

export function getBlockTool(blockName) {
    let block = mcdata.blocksByName[blockName];
    if (!block || !block.harvestTools) {
        return null;
    }
    return getItemName(Object.keys(block.harvestTools)[0]);  // Double check first tool is always simplest
}

export function makeItem(name, amount=1) {
    return new Item(getItemId(name), amount);
}

/**
 * Returns the number of ingredients required to use the recipe once.
 * 
 * @param {Recipe} recipe
 * @returns {Object<mc.ItemName, number>} an object describing the number of each ingredient.
 */
export function ingredientsFromPrismarineRecipe(recipe) {
    let requiredIngedients = {};
    if (recipe.inShape)
        for (const ingredient of recipe.inShape.flat()) {
            if(ingredient.id<0) continue; //prismarine-recipe uses id -1 as an empty crafting slot
            const ingredientName = getItemName(ingredient.id);
            requiredIngedients[ingredientName] ??=0;
            requiredIngedients[ingredientName] += ingredient.count;
        }
    if (recipe.ingredients)
        for (const ingredient of recipe.ingredients) {
            if(ingredient.id<0) continue;
            const ingredientName = getItemName(ingredient.id);
            requiredIngedients[ingredientName] ??=0;
            requiredIngedients[ingredientName] -= ingredient.count;
            //Yes, the `-=` is intended.
            //prismarine-recipe uses positive numbers for the shaped ingredients but negative for unshaped.
            //Why this is the case is beyond my understanding.
        }
    return requiredIngedients;
}

/**
 * Calculates the number of times an action, such as a crafing recipe, can be completed before running out of resources.
 * @template T - doesn't have to be an item. This could be any resource.
 * @param {Object.<T, number>} availableItems - The resources available; e.g, `{'cobble_stone': 7, 'stick': 10}`
 * @param {Object.<T, number>} requiredItems - The resources required to complete the action once; e.g, `{'cobble_stone': 3, 'stick': 2}`
 * @param {boolean} discrete - Is the action discrete?
 * @returns {{num: number, limitingResource: (T | null)}} the number of times the action can be completed and the limmiting resource; e.g `{num: 2, limitingResource: 'cobble_stone'}`
 */
export function calculateLimitingResource(availableItems, requiredItems, discrete=true) {
    let limitingResource = null;
    let num = Infinity;
    for (const itemType in requiredItems) {
        if (availableItems[itemType] < requiredItems[itemType] * num) {
            limitingResource = itemType;
            num = availableItems[itemType] / requiredItems[itemType];
        }
    }
    if(discrete) num = Math.floor(num);
    return {num, limitingResource}
}

let loopingItems = new Set();

export function initializeLoopingItems() {

    loopingItems = new Set(['coal',
        'wheat',
        'bone_meal',
        'diamond',
        'emerald',
        'raw_iron',
        'raw_gold',
        'redstone',
        'blue_wool',
        'packed_mud',
        'raw_copper',
        'iron_ingot',
        'dried_kelp',
        'gold_ingot',
        'slime_ball',
        'black_wool',
        'quartz_slab',
        'copper_ingot',
        'lapis_lazuli',
        'honey_bottle',
        'rib_armor_trim_smithing_template',
        'eye_armor_trim_smithing_template',
        'vex_armor_trim_smithing_template',
        'dune_armor_trim_smithing_template',
        'host_armor_trim_smithing_template',
        'tide_armor_trim_smithing_template',
        'wild_armor_trim_smithing_template',
        'ward_armor_trim_smithing_template',
        'coast_armor_trim_smithing_template',
        'spire_armor_trim_smithing_template',
        'snout_armor_trim_smithing_template',
        'shaper_armor_trim_smithing_template',
        'netherite_upgrade_smithing_template',
        'raiser_armor_trim_smithing_template',
        'sentry_armor_trim_smithing_template',
        'silence_armor_trim_smithing_template',
        'wayfinder_armor_trim_smithing_template']);
}


/**
 * Gets a detailed plan for crafting an item considering current inventory
 */
export function getDetailedCraftingPlan(targetItem, count = 1, current_inventory = {}) {
    initializeLoopingItems();
    if (!targetItem || count <= 0 || !getItemId(targetItem)) {
        return "Invalid input. Please provide a valid item name and positive count.";
    }

    if (isBaseItem(targetItem)) {
        const available = current_inventory[targetItem] || 0;
        if (available >= count) return "You have all required items already in your inventory!";
        return `${targetItem} is a base item, you need to find ${count - available} more in the world`;
    }

    const inventory = { ...current_inventory };
    const leftovers = {};
    const plan = craftItem(targetItem, count, inventory, leftovers);
    return formatPlan(targetItem, plan);
}

function isBaseItem(item) {
    return loopingItems.has(item) || getItemCraftingRecipes(item) === null;
}

function craftItem(item, count, inventory, leftovers, crafted = { required: {}, steps: [], leftovers: {} }) {
    // Check available inventory and leftovers first
    const availableInv = inventory[item] || 0;
    const availableLeft = leftovers[item] || 0;
    const totalAvailable = availableInv + availableLeft;

    if (totalAvailable >= count) {
        // Use leftovers first, then inventory
        const useFromLeft = Math.min(availableLeft, count);
        leftovers[item] = availableLeft - useFromLeft;
        
        const remainingNeeded = count - useFromLeft;
        if (remainingNeeded > 0) {
            inventory[item] = availableInv - remainingNeeded;
        }
        return crafted;
    }

    // Use whatever is available
    const stillNeeded = count - totalAvailable;
    if (availableLeft > 0) leftovers[item] = 0;
    if (availableInv > 0) inventory[item] = 0;

    if (isBaseItem(item)) {
        crafted.required[item] = (crafted.required[item] || 0) + stillNeeded;
        return crafted;
    }

    const recipe = getItemCraftingRecipes(item)?.[0];
    if (!recipe) {
        crafted.required[item] = stillNeeded;
        return crafted;
    }

    const [ingredients, result] = recipe;
    const craftedPerRecipe = result.craftedCount;
    const batchCount = Math.ceil(stillNeeded / craftedPerRecipe);
    const totalProduced = batchCount * craftedPerRecipe;

    // Add excess to leftovers
    if (totalProduced > stillNeeded) {
        leftovers[item] = (leftovers[item] || 0) + (totalProduced - stillNeeded);
    }

    // Process each ingredient
    for (const [ingredientName, ingredientCount] of Object.entries(ingredients)) {
        const totalIngredientNeeded = ingredientCount * batchCount;
        craftItem(ingredientName, totalIngredientNeeded, inventory, leftovers, crafted);
    }

    // Add crafting step
    const stepIngredients = Object.entries(ingredients)
        .map(([name, amount]) => `${amount * batchCount} ${name}`)
        .join(' + ');
    crafted.steps.push(`Craft ${stepIngredients} -> ${totalProduced} ${item}`);

    return crafted;
}

function formatPlan(targetItem, { required, steps, leftovers }) {
    const lines = [];

    if (Object.keys(required).length > 0) {
        lines.push('You are missing the following items:');
        Object.entries(required).forEach(([item, count]) => 
            lines.push(`- ${count} ${item}`));
        lines.push('\nOnce you have these items, here\'s your crafting plan:');
    } else {
        lines.push('You have all items required to craft this item!');
        lines.push('Here\'s your crafting plan:');
    }

    lines.push('');
    lines.push(...steps);

    if (Object.keys(required).some(item => item.includes('oak')) && !targetItem.includes('oak')) {
        lines.push('Note: Any varient of wood can be used for this recipe.');
    }

    if (Object.keys(leftovers).length > 0) {
        lines.push('\nYou will have leftover:');
        Object.entries(leftovers).forEach(([item, count]) => 
            lines.push(`- ${count} ${item}`));
    }

    return lines.join('\n');
}
