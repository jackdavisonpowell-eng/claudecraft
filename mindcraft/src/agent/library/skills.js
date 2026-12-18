import * as mc from "../../utils/mcdata.js";
import * as world from "./world.js";
import pf from 'mineflayer-pathfinder';
import Vec3 from 'vec3';
import settings from "../../../settings.js";
import { theirs, nearestOf, myFurnace } from "../claims.js";
import { bestWeapon, dropJunk, fight, isBuried, isJunkItem, isNight, junkList, leavePerch, markChest, onPerch, digLedge, swimToLedge } from "../survival.js";

const blockPlaceDelay = settings.block_place_delay == null ? 0 : settings.block_place_delay;
const useDelay = blockPlaceDelay > 0;

// storage and workstations: building code kept "fortifying" the base by smashing chests and furnaces to place cobblestone there
const PROTECTED = /chest$|barrel$|furnace$|^smoker$|^crafting_table$|_bed$|shulker_box$|anvil$|^enchanting_table$|^brewing_stand$/;

export function log(bot, ...parts) {
    // the model writes console.log('label', value): only 'label' used to survive, so it debugged blind
    bot.output += parts.map(p => typeof p === 'object' && p !== null ? JSON.stringify(p) : String(p)).join(' ') + '\n';
}

async function autoLight(bot) {
    if (world.shouldPlaceTorch(bot)) {
        try {
            const pos = world.getPosition(bot);
            return await placeBlock(bot, 'torch', pos.x, pos.y, pos.z, 'bottom', true);
        } catch (err) {return false;}
    }
    return false;
}

async function equipHighestAttack(bot) {
    const weapon = bestWeapon(bot);
    if (weapon) await bot.equip(weapon, 'hand');
}

function canBreak(bot, block) {
    return block.canHarvest(bot.heldItem ? bot.heldItem.type : null) || (block.diggable && bot.digTime(block) <= 16000);
}

// a chest with a solid block on its lid doesn't open: no error, it just never answers
async function clearLid(bot, chest) {
    const above = bot.blockAt(chest.position.offset(0, 1, 0));
    if (!above || above.boundingBox !== 'block' || /chest|glass|slab|stairs|leaves/.test(above.name)) return;
    await bot.tool.equipForBlock(above);
    await bot.dig(above, true);
    log(bot, `Removed ${above.name} that was blocking the chest lid.`);
}

function canReach(bot, block) {
    if (bot.entity.position.offset(0, 1.6, 0).distanceTo(block.position.offset(0.5, 0.5, 0.5)) <= 5) return true;
    log(bot, `Could not get close enough to the ${block.name} at ${block.position}. Try again, or clear a path to it first.`);
    return false;
}

// The recipe variant this inventory is closest to, counting logs as the planks they would make.
function closestRecipe(itemName, inv) {
    const short = (recipe, have) => Object.entries(recipe).reduce((n, [item, need]) => n + Math.max(0, need - have(item)), 0);
    const withLogs = item => (inv[item] || 0) + (item.endsWith('_planks') ? 4 * ((inv[item.replace(/_planks$/, '_log')] || 0) + (inv[item.replace(/_planks$/, '_stem')] || 0)) : 0);
    const ranked = mc.getItemCraftingRecipes(itemName).map(([recipe]) => ({ recipe, a: short(recipe, withLogs), b: short(recipe, i => inv[i] || 0) }))
        .sort((x, y) => x.a - y.a || x.b - y.b);
    const recipe = ranked[0].recipe;
    const missing = Object.fromEntries(Object.entries(recipe).map(([item, need]) => [item, need - (inv[item] || 0)]).filter(([, n]) => n > 0));
    return { recipe, missing };
}
const planksOf = log => log.replace(/_(log|stem)$/, '_planks'); // nether trees are stems
const mostHeld = (inv, suffix) => Object.keys(inv).filter(k => (k.endsWith(suffix) || suffix === '_log' && /^(crimson|warped)_stem$/.test(k)) && !k.startsWith('stripped_') && inv[k] > 0).sort((a, b) => inv[b] - inv[a])[0];

// Where a table or furnace can go: free ground in reach, else a hole dug beside us (in a one-wide tunnel there is no free spot)
async function roomFor(bot, not = []) {
    const free = world.getNearestFreeSpace(bot, 1, 4, not);
    if (free && free.distanceTo(bot.entity.position) < 4.5) return free;
    const me = bot.entity.position.floored(), movements = new pf.Movements(bot);
    for (const up of [0, 1]) for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const b = bot.blockAt(me.offset(x, up, z));
        if (b?.boundingBox !== 'block' || PROTECTED.test(b.name) || !movements.safeToBreak(b) || !canBreak(bot, b)) continue;
        await bot.tool.equipForBlock(b);
        try { await bot.dig(b, true); return b.position; } catch { /* the next side */ }
    }
    return free ?? null;
}

// With every slot taken the result of a craft is thrown on the ground, and can not be picked up again. Make a slot free first.
async function roomForCraft(bot, itemName, recipe, uses) {
    const items = bot.inventory.items();
    if (bot.inventory.emptySlotCount() > 0) return true;
    if (items.some(i => i.name === itemName && i.count + recipe.result.count <= i.stackSize)) return true;
    if (Object.entries(uses).some(([name, n]) => items.filter(i => i.name === name).reduce((c, i) => c + i.count, 0) === n)) return true; // the last of it goes into the craft
    const junk = Object.fromEntries(junkList(bot));
    const out = items.filter(i => i.count <= (junk[i.name] ?? 0) && !uses[i.name]).sort((a, b) => a.count - b.count)[0] ??
        items.filter(i => !uses[i.name] && bagWorth(items, i) <= 1).sort((a, b) => a.count - b.count)[0]; // not junk by name, but worth less than a tool
    if (!out) { log(bot, `Not crafted: your bag is full (36 of 36 slots), so the ${itemName} would fall on the ground. Throw something out with !discard, or put things in a chest, then craft again.`); return false; }
    await bot.tossStack(out);
    log(bot, `Your bag was full: threw out ${out.count} ${out.name} to make room.`);
    return true;
}

export async function craftRecipe(bot, itemName, num=1, prepared=false, madeTable=false) {
    /**
     * Attempt to craft the given item name from a recipe. May craft many items.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} itemName, the item name to craft.
     * @returns {Promise<boolean>} true if the recipe was crafted, false otherwise.
     * @example
     * await skills.craftRecipe(bot, "stick");
     **/
    let placedTable = false;

    if (itemName.endsWith('_planks')) {
        const inv = world.getInventoryCounts(bot), held = mostHeld(inv, '_log');
        if (held && !inv[itemName.replace(/_planks$/, '_log')] && planksOf(held) !== itemName) {
            const planks = planksOf(held);
            log(bot, `You have ${held}, not ${itemName.replace(/_planks$/, '_log')}: crafting ${planks} instead, any planks work in recipes.`);
            itemName = planks;
        }
    }

    if (!mc.getItemCraftingRecipes(itemName)?.length) {
        log(bot, `${itemName} is either not an item, or it does not have a crafting recipe!`);
        return false;
    }

    await bot.emptyGrid(); // what is stuck in the 2x2 grid counts as ours, but no recipe can use it
    // get recipes that don't require a crafting table
    let recipes = bot.recipesFor(mc.getItemId(itemName), null, 1, null); 
    let craftingTable = null;
    const craftingTableRange = 16;
    placeTable: if (!recipes || recipes.length === 0) {
        recipes = bot.recipesFor(mc.getItemId(itemName), null, 1, true);
        if(!recipes || recipes.length === 0) break placeTable; //Don't bother going to the table if we don't have the required resources.

        // Look for crafting table
        craftingTable = world.getNearestBlock(bot, 'crafting_table', craftingTableRange);
        if (craftingTable === null){

            // Try to place crafting table
            if (madeTable) for (let t = 0; t < 15 && !world.getInventoryCounts(bot)['crafting_table']; t++) await new Promise(r => setTimeout(r, 100)); // the bag lags behind the craft
            let hasTable = world.getInventoryCounts(bot)['crafting_table'] > 0;
            if (hasTable) {
                for (const tried = []; tried.length < 4 && !craftingTable;) { // a spot can look free and still refuse it: try the next
                    const pos = await roomFor(bot, tried);
                    if (bot.interrupt_code) return false;
                    if (!pos) { log(bot, 'No room here for the crafting table: move to a more open spot.'); return false; }
                    tried.push(pos);
                    await placeBlock(bot, 'crafting_table', pos.x, pos.y, pos.z);
                    craftingTable = world.getNearestBlock(bot, 'crafting_table', craftingTableRange);
                }
                if (craftingTable) {
                    recipes = bot.recipesFor(mc.getItemId(itemName), null, 1, craftingTable);
                    placedTable = true;
                }
                else { log(bot, 'Could not set the crafting table down here: move a few blocks and try again.'); return false; }
            }
            else {
                // make the table ourselves when there is wood for it
                const inv = world.getInventoryCounts(bot), wood = Object.entries(inv).reduce((n, [k, c]) => n + (k.endsWith('_planks') ? c : /_log$|^(crimson|warped)_stem$/.test(k) ? c * 4 : 0), 0);
                if (!madeTable && wood >= 4 && await craftRecipe(bot, 'crafting_table', 1, false, true)) for (let t = 0; t < 10 && !world.getInventoryCounts(bot)['crafting_table']; t++) await new Promise(r => setTimeout(r, 100));
                if (!madeTable && world.getInventoryCounts(bot)['crafting_table']) return await craftRecipe(bot, itemName, num, false, true);
                log(bot, `Crafting ${itemName} requires a crafting table (4 planks).`)
                return false;
            }
        }
        else {
            recipes = bot.recipesFor(mc.getItemId(itemName), null, 1, craftingTable);
        }
    }
    if (!recipes || recipes.length === 0) {
        const inv = world.getInventoryCounts(bot);
        const { recipe: wanted, missing } = closestRecipe(itemName, inv);
        const logs = mostHeld(inv, '_log');
        const woodOnly = Object.keys(missing).length > 0 && Object.keys(missing).every(k => k.endsWith('_planks') || k === 'stick');
        if (!prepared && woodOnly && (logs || (missing.stick && mostHeld(inv, '_planks')))) {
            const planks = Object.entries(missing).reduce((n, [k, v]) => n + (k === 'stick' ? 2 * Math.ceil(v / 4) : v), 0);
            if (logs) await craftRecipe(bot, planksOf(logs), Math.ceil(planks / 4), true);
            if (missing.stick) await craftRecipe(bot, 'stick', Math.ceil(missing.stick / 4), true);
            return await craftRecipe(bot, itemName, num, true, madeTable);
        }
        // the recipe list starts with oak, so every message asked for oak: name a wood only when the item is made of that wood
        const oak = !itemName.startsWith('oak_');
        const list = o => Object.entries(o).map(([key, value]) => `${oak && key === 'oak_planks' ? 'planks' : key}: ${value}`).join(', ');
        const anyWood = Object.keys(wanted).some(k => k.endsWith('_planks')) ? ' (any wood type works)' : '';
        log(bot, `You do not have the resources to craft a ${itemName}. It requires: ${list(wanted)}${anyWood}. Still missing: ${list(missing) || 'nothing, try again'}.`);
        if (placedTable) {
            await collectBlock(bot, 'crafting_table', 1);
        }
        return false;
    }
    
    if (craftingTable && bot.entity.position.distanceTo(craftingTable.position) > 4) {
        await goToNearestBlock(bot, 'crafting_table', 4, craftingTableRange);
    }
    if (craftingTable && !canReach(bot, craftingTable)) return false;

    const recipe = recipes[0];
    console.log('crafting...');
    //Check that the agent has sufficient items to use the recipe `num` times.
    const inventory = world.getInventoryCounts(bot); //Items in the agents inventory
    const requiredIngredients = mc.ingredientsFromPrismarineRecipe(recipe); //Items required to use the recipe once.
    const craftLimit = mc.calculateLimitingResource(inventory, requiredIngredients);
    
    if (!await roomForCraft(bot, itemName, recipe, requiredIngredients)) {
        if (placedTable) await collectBlock(bot, 'crafting_table', 1);
        return false;
    }
    const made = world.getInventoryCounts(bot)[itemName] || 0;
    try { await bot.craft(recipe, Math.min(craftLimit.num, num), craftingTable); }
    catch (err) { // the item counts were a moment out of date, usually right after picking something up
        if (bot.interrupt_code) throw err;
        if (bot.currentWindow) bot.closeWindow(bot.currentWindow);
        await new Promise(r => setTimeout(r, 600));
        if ((world.getInventoryCounts(bot)[itemName] || 0) <= made) await bot.craft(recipe, 1, craftingTable);
    }
    const now = () => world.getInventoryCounts(bot)[itemName] || 0;
    for (let t = 0; t < 8 && now() <= made; t++) await new Promise(r => setTimeout(r, 50));
    if (now() <= made) {
        log(bot, `Crafting ${itemName} went wrong: none arrived in your bag (you have ${now()}). Check !inventory and try again.`);
        if (placedTable) await collectBlock(bot, 'crafting_table', 1);
        return false;
    }
    if(craftLimit.num<num) log(bot, `Not enough ${craftLimit.limitingResource} to craft ${num}, crafted ${craftLimit.num}. You now have ${world.getInventoryCounts(bot)[itemName]} ${itemName}.`);
    else log(bot, `Successfully crafted ${itemName}, you now have ${world.getInventoryCounts(bot)[itemName]} ${itemName}.`);
    if (/^(iron|diamond)_(sword|pickaxe|helmet|chestplate|leggings|boots)$/.test(itemName)) { // one iron sword in four was a spare, while the armor stayed unfinished
        if (made > 0 && now() > 1) log(bot, `That is a spare: you already had ${made} ${itemName}.`);
        const ARMOR = { helmet: 5, chestplate: 8, leggings: 7, boots: 4 }, bag = world.getInventoryCounts(bot);
        const open = Object.entries(ARMOR).filter(([piece]) => !['iron', 'diamond', 'netherite'].some(m => bag[`${m}_${piece}`]));
        if (open.length) log(bot, `Iron armor still missing: ${open.map(([piece, n]) => `${piece} (${n} ingots)`).join(', ')}. You have ${bag.iron_ingot ?? 0} iron_ingot and ${bag.raw_iron ?? 0} raw_iron.`);
        else if (itemName.startsWith('iron_')) log(bot, 'You have all four armor pieces.');
    }
    if (placedTable) {
        await collectBlock(bot, 'crafting_table', 1);
    }

    //Equip any armor the bot may have crafted.
    //There is probablly a more efficient method than checking the entire inventory but this is all mineflayer-armor-manager provides. :P
    bot.armorManager.equipAll(); 

    return true;
}

export async function wait(bot, milliseconds) {
    /**
     * Waits for the given number of milliseconds.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {number} milliseconds, the number of milliseconds to wait.
     * @returns {Promise<boolean>} true if the wait was successful, false otherwise.
     * @example
     * await skills.wait(bot, 1000);
     **/
    // setTimeout is disabled to prevent unawaited code, so this is a safe alternative that enables interrupts
    let timeLeft = milliseconds;
    let startTime = Date.now();
    
    while (timeLeft > 0) {
        if (bot.interrupt_code) return false;
        
        let waitTime = Math.min(2000, timeLeft);
        await new Promise(resolve => setTimeout(resolve, waitTime));
        
        let elapsed = Date.now() - startTime;
        timeLeft = milliseconds - elapsed;
    }
    return true;
}

export async function smeltItem(bot, itemName, num=1) {
    /**
     * Puts 1 coal in furnace and smelts the given item name, waits until the furnace runs out of fuel or input items.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} itemName, the item name to smelt. Ores must contain "raw" like raw_iron.
     * @param {number} num, the number of items to smelt. Defaults to 1.
     * @returns {Promise<boolean>} true if the item was smelted, false otherwise. Fail
     * @example
     * await skills.smeltItem(bot, "raw_iron");
     * await skills.smeltItem(bot, "beef");
     **/

    if (!mc.isSmeltable(itemName)) {
        log(bot, `Cannot smelt ${itemName}. Hint: make sure you are smelting the 'raw' item.`);
        return false;
    }

    let placedFurnace = false;
    let furnaceBlock = undefined;
    const furnaceRange = 16;
    furnaceBlock = myFurnace(bot, furnaceRange);
    if (!furnaceBlock && !(world.getInventoryCounts(bot)['furnace'] > 0)) { // make one ourselves when there is stone for it
        const inv = world.getInventoryCounts(bot);
        if (['cobblestone', 'cobbled_deepslate', 'blackstone'].some(k => inv[k] >= 8)) await craftRecipe(bot, 'furnace', 1);
    }
    if (!furnaceBlock){
        // Try to place furnace
        let hasFurnace = world.getInventoryCounts(bot)['furnace'] > 0;
        if (hasFurnace) {
            let pos = await roomFor(bot);
            if (!pos) { log(bot, 'No room here for the furnace: move to a more open spot.'); return false; }
            await placeBlock(bot, 'furnace', pos.x, pos.y, pos.z);
            furnaceBlock = myFurnace(bot, furnaceRange);
            placedFurnace = true;
        }
    }
    if (!furnaceBlock){
        log(bot, `There is no furnace nearby and you have no furnace (8 cobblestone).`)
        return false;
    }
    if (bot.entity.position.distanceTo(furnaceBlock.position) > 4) {
        await goToPosition(bot, furnaceBlock.position.x, furnaceBlock.position.y, furnaceBlock.position.z, 3);
    }
    bot.modes.pause('unstuck');
    await bot.lookAt(furnaceBlock.position);

    console.log('smelting...');
    if (!canReach(bot, furnaceBlock)) return false;
    const furnace = await bot.openFurnace(furnaceBlock);
    // check if the furnace is already smelting something
    let input_item = furnace.inputItem();
    if (input_item && input_item.type !== mc.getItemId(itemName) && input_item.count > 0) {
        // TODO: check if furnace is currently burning fuel. furnace.fuel is always null, I think there is a bug.
        // This only checks if the furnace has an input item, but it may not be smelting it and should be cleared.
        log(bot, `The furnace is currently smelting ${mc.getItemName(input_item.type)}.`);
        if (placedFurnace)
            await collectBlock(bot, 'furnace', 1);
        return false;
    }
    // check if the bot has enough items to smelt
    let inv_counts = world.getInventoryCounts(bot);
    if (!inv_counts[itemName] || inv_counts[itemName] < num) {
        log(bot, `You do not have enough ${itemName} to smelt.`);
        if (placedFurnace)
            await collectBlock(bot, 'furnace', 1);
        return false;
    }

    // fuel the furnace
    if (!furnace.fuelItem()) {
        let fuel = mc.getSmeltingFuel(bot);
        if (!fuel) {
            log(bot, `You have no fuel to smelt ${itemName}, you need coal, charcoal, or wood.`);
            if (placedFurnace)
                await collectBlock(bot, 'furnace', 1);
            return false;
        }
        log(bot, `Using ${fuel.name} as fuel.`);

        const put_fuel = Math.ceil(num / mc.getFuelSmeltOutput(fuel.name));

        if (fuel.count < put_fuel) {
            log(bot, `You don't have enough ${fuel.name} to smelt ${num} ${itemName}; you need ${put_fuel}.`);
            if (placedFurnace)
                await collectBlock(bot, 'furnace', 1);
            return false;
        }
        await furnace.putFuel(fuel.type, null, put_fuel);
        log(bot, `Added ${put_fuel} ${mc.getItemName(fuel.type)} to furnace fuel.`);
        console.log(`Added ${put_fuel} ${mc.getItemName(fuel.type)} to furnace fuel.`)
    }
    // put the items in the furnace
    await furnace.putInput(mc.getItemId(itemName), null, num);
    // wait for the items to smelt
    let total = 0;
    let smelted_item = null;
    await new Promise(resolve => setTimeout(resolve, 200));
    // Watch the furnace itself, not a fixed time per item: one item takes 200 ticks, which is over 11 s when the server runs slow.
    let last_change = Date.now();
    let last_progress = furnace.progress;
    while (total < num) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        if (furnace.outputItem()) {
            smelted_item = await furnace.takeOutput();
            if (smelted_item) {
                total += smelted_item.count;
                last_change = Date.now();
            }
        }
        if (furnace.progress !== last_progress) {
            last_progress = furnace.progress;
            last_change = Date.now();
        }
        if (Date.now() - last_change > 11000) {
            break; // the furnace has stood still for 11 seconds
        }
        if (bot.interrupt_code) {
            break;
        }
    }
    // take all remaining in input/fuel slots
    if (furnace.inputItem()) {
        await furnace.takeInput();
    }
    if (furnace.fuelItem()) {
        await furnace.takeFuel();
    }

    await bot.closeWindow(furnace);

    if (placedFurnace) {
        await collectBlock(bot, 'furnace', 1);
    }
    if (total === 0) {
        log(bot, `Failed to smelt ${itemName}.`);
        return false;
    }
    if (total < num) {
        log(bot, `Only smelted ${total} ${mc.getItemName(smelted_item.type)}.`);
        return false;
    }
    log(bot, `Successfully smelted ${itemName}, got ${total} ${mc.getItemName(smelted_item.type)}.`);
    return true;
}

export async function clearNearestFurnace(bot) {
    /**
     * Clears the nearest furnace of all items.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @returns {Promise<boolean>} true if the furnace was cleared, false otherwise.
     * @example
     * await skills.clearNearestFurnace(bot);
     **/
    let furnaceBlock = myFurnace(bot, 32);
    if (!furnaceBlock) {
        log(bot, `No furnace nearby to clear.`);
        return false;
    }
    if (bot.entity.position.distanceTo(furnaceBlock.position) > 4) {
        await goToPosition(bot, furnaceBlock.position.x, furnaceBlock.position.y, furnaceBlock.position.z, 3);
    }

    console.log('clearing furnace...');
    if (!canReach(bot, furnaceBlock)) return false;
    const furnace = await bot.openFurnace(furnaceBlock);
    console.log('opened furnace...')
    // take the items out of the furnace
    let smelted_item, intput_item, fuel_item;
    if (furnace.outputItem())
        smelted_item = await furnace.takeOutput();
    if (furnace.inputItem())
        intput_item = await furnace.takeInput();
    if (furnace.fuelItem())
        fuel_item = await furnace.takeFuel();
    console.log(smelted_item, intput_item, fuel_item)
    let smelted_name = smelted_item ? `${smelted_item.count} ${smelted_item.name}` : `0 smelted items`;
    let input_name = intput_item ? `${intput_item.count} ${intput_item.name}` : `0 input items`;
    let fuel_name = fuel_item ? `${fuel_item.count} ${fuel_item.name}` : `0 fuel items`;
    log(bot, `Cleared furnace, received ${smelted_name}, ${input_name}, and ${fuel_name}.`);
    return true;

}


export async function attackNearest(bot, mobType, kill=true) {
    /**
     * Attack mob of the given type.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} mobType, the type of mob to attack.
     * @param {boolean} kill, whether or not to continue attacking until the mob is dead. Defaults to true.
     * @returns {Promise<boolean>} true if the mob was attacked, false if the mob type was not found.
     * @example
     * await skills.attackNearest(bot, "zombie", true);
     **/
    bot.modes.pause('cowardice');
    if (mobType === 'drowned' || mobType === 'cod' || mobType === 'salmon' || mobType === 'tropical_fish' || mobType === 'squid')
        bot.modes.pause('self_preservation'); // so it can go underwater. TODO: have an drowning mode so we don't turn off all self_preservation
    const mob = world.getNearbyEntities(bot, 24).find(entity => entity.name === mobType);
    if (mob) {
        return await attackEntity(bot, mob, kill);
    }
    log(bot, 'Could not find any '+mobType+' to attack.');
    return false;
}

export async function attackEntity(bot, entity, kill=true) {
    /**
     * Attack mob of the given type.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {Entity} entity, the entity to attack.
     * @returns {Promise<boolean>} true if the entity was attacked, false if interrupted
     * @example
     * await skills.attackEntity(bot, entity);
     **/

    let pos = entity.position;
    await equipHighestAttack(bot)

    if (!kill) {
        if (bot.entity.position.distanceTo(pos) > 5) {
            console.log('moving to mob...')
            await goToPosition(bot, pos.x, pos.y, pos.z);
        }
        console.log('attacking mob...')
        await bot.attack(entity);
    }
    else {
        bot.pvp.attack(entity);
        while (world.getNearbyEntities(bot, 24).includes(entity)) {
            await new Promise(resolve => setTimeout(resolve, 1000));
            if (bot.interrupt_code) {
                bot.pvp.stop();
                return false;
            }
        }
        log(bot, `Successfully killed ${entity.name}.`);
        await pickupNearbyItems(bot);
        return true;
    }
}

export async function defendSelf(bot, range=9) {
    /**
     * Defend yourself from all nearby hostile mobs until there are no more.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {number} range, the range to look for mobs. Defaults to 8.
     * @returns {Promise<boolean>} true if the bot found any enemies and has killed them, false if no entities were found.
     * @example
     * await skills.defendSelf(bot);
     * **/
    bot.modes.pause('self_defense');
    bot.modes.pause('cowardice');
    const before = Math.round(bot.health), result = await fight(bot, range), now = Math.round(bot.health);
    log(bot, {
        won: 'Successfully defended self.',
        none: 'No enemies nearby to defend self from.',
        'holed up': `Was losing at ${before} health, so walled in: ${now > before + 1 ? `healed to ${now}` : `still at ${now} health, you did not heal (hunger ${bot.food}, you need 18 to heal: get food)`}. The walls around you are your own blocks. Any mob outside is still there: go on with sword in hand.`,
        fled: 'Ran from a fight that could not be won. Get a sword and armor before going back.',
    }[result] || `Fight ended: ${result}.`);
    return result === 'won' || result === 'fled' || result === 'holed up';
}



// collect() first waits for any earlier collect() to finish, so one that froze blocked every later one until the 10 s
// timer killed the bot. Give up on an interrupt or after a minute, and only count blocks that are really gone.
async function collectOrGiveUp(bot, block) {
    bot.collectBlock.targets.clear();
    let timer;
    const start = Date.now();
    const giveUp = new Promise(resolve => {
        timer = setInterval(() => { if (bot.interrupt_code || Date.now() - start > 60000) resolve('gave up'); }, 100);
    });
    const collecting = bot.collectBlock.collect(block);
    collecting.catch(() => {}); // it may still fail after we stopped waiting
    try {
        const result = await Promise.race([collecting, giveUp]);
        if (result === 'gave up') {
            bot.stopDigging();
            bot.pathfinder.setGoal(null);
            return false;
        }
        return bot.blockAt(block.position)?.name !== block.name;
    } finally {
        clearInterval(timer);
        bot.collectBlock.targets.clear();
    }
}

// the block we stand on, with a long fall under it: solo_8 mined its own pillar away in the nether. And the rest of a bridge, one block wide:
// solo_1 needed cobblestone, dug its own up on both sides and stood on the last block for an hour and a half. Scout did the same with dirt at dusk
function holdsUsUp(bot, p) {
    const me = bot.entity.position, name = bot.blockAt(p)?.name || '', solid = (x, y, z) => bot.blockAt(p.offset(x, y, z))?.boundingBox === 'block';
    const under = p.y === Math.floor(me.y - 0.01) && Math.abs(p.x + 0.5 - me.x) <= 0.8 && Math.abs(p.z + 0.5 - me.z) <= 0.8;
    const bridge = () => Math.abs(p.y + 1 - me.y) <= 3 && (!!bot.claims?.on() && /dirt|grass_block|stone$|netherrack|_planks$/.test(name) || mc.BRIDGE.includes(name) && !solid(0, 1, 0) && (!solid(1, 0, 0) && !solid(-1, 0, 0) || !solid(0, 0, 1) && !solid(0, 0, -1)));
    if (!under && !bridge()) return false; // he may be down in a hole he just dug
    for (let d = 1; d <= 3; d++) if (solid(0, -d, 0)) return false;
    return true;
}

export async function collectBlock(bot, blockType, num=1, exclude=null, exact=false) {
    /**
     * Collect one of the given block type.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} blockType, the type of block to collect.
     * @param {number} num, the number of blocks to collect. Defaults to 1.
     * @param {list} exclude, a list of positions to exclude from the search. Defaults to null.
     * @param {boolean} exact, only this kind of wood and not the closest tree of any kind. Defaults to false.
     * @returns {Promise<boolean>} true if the block was collected, false if the block type was not found.
     * @example
     * await skills.collectBlock(bot, "oak_log");
     **/
    if (num < 1) {
        log(bot, `Invalid number of blocks to collect: ${num}.`);
        return false;
    }
    if (blockType === 'obsidian') {
        const got = await (await import('./nether.js')).mineObsidian(bot, num);
        num -= got;
        if (num <= 0 || bot.interrupt_code) return got > 0;
        // what it cannot get from above is fine to mine the plain way, unless lava is near
        exclude = [...(exclude ?? []), ...world.getNearestBlocksWhere(bot, b => b.name === 'obsidian', 64, 400).map(b => b.position).filter(p => {
            for (let x = -2; x <= 2; x++) for (let y = -2; y <= 1; y++) for (let z = -2; z <= 2; z++) if (bot.blockAt(p.offset(x, y, z))?.name === 'lava') return true;
            return false;
        })];
    }
    let blocktypes = [blockType];
    if (blockType === 'coal' || blockType === 'diamond' || blockType === 'emerald' || blockType === 'iron' || blockType === 'gold' || blockType === 'lapis_lazuli' || blockType === 'redstone')
        blocktypes.push(blockType+'_ore');
    if (blockType.endsWith('ore'))
        blocktypes.push('deepslate_'+blockType);
    if (blockType === 'dirt')
        blocktypes.push('grass_block');
    if (blockType === 'cobblestone')
        blocktypes.push('stone');
    const isLiquid = blockType === 'lava' || blockType === 'water';

    let collected = 0, unreachable = 0;
    // Two of three wood commands said oak_log, whatever trees stood there, and a bot in a dark oak forest went down a mineshaft for oak.
    // Every recipe takes any wood: the tree that is easiest to get to, of any kind.
    const wood = /_log$/.test(blockType) && !blockType.startsWith('stripped_'), others = {};
    if (wood && !exact) blocktypes = bot.registry.blocksArray.map(b => b.name).filter(n => /_log$/.test(n) && !n.startsWith('stripped_'));

    const movements = new pf.Movements(bot);
    movements.dontMineUnderFallingBlock = false;
    movements.dontCreateFlow = true;

    // Blocks to ignore safety for, usually next to lava/water
    const unsafeBlocks = ['obsidian'];

    for (let i=0; i<num; i++) {
        if (bot.interrupt_code)
            break; // a cancelled dig lands in the catch below, which would go on to dig the next block
        let blocks = world.getNearestBlocksWhere(bot, block => {
            if (!blocktypes.includes(block.name)) {
                return false;
            }
            if (exclude && block.position) { // asked about a block type first, with no position: that crashed the whole command
                for (let position of exclude) {
                    if (block.position.x === position.x && block.position.y === position.y && block.position.z === position.z) {
                        return false;
                    }
                }
            }
            if (isLiquid) {
                // collect only source blocks
                return block.metadata === 0;
            }
            
            if (block.position && (holdsUsUp(bot, block.position) || theirs(bot, block, true))) return false;
            // nether trees at the edge of the lava sea: two bots in full iron fell in chopping one, and solo_14 dug up into the lava from its tunnel
            if (block.position && /^(crimson|warped)_stem$/.test(block.name) && (block.position.y < 35 || bot.entity.position.y < 31)) return false;
            return movements.safeToBreak(block) || unsafeBlocks.includes(block.name);
        }, 64, wood ? 200 : 1);
        if (wood) { const me = bot.entity.position, far = b => Math.hypot(b.position.x - me.x, b.position.z - me.z) + 3 * Math.abs(b.position.y - me.y) + (b.name === blockType ? 0 : 2); blocks.sort((a, b) => far(a) - far(b)); }

        if (blocks.length === 0) {
            if (collected === 0)
                log(bot, (wood && !exact ? 'No wood of any kind nearby to collect.' : `No ${blockType} nearby to collect.`) + (bot.claims?.on() && bot.findBlock({ matching: b => b.name === blockType, maxDistance: 24, useExtraInfo: b => theirs(bot, b, true) }) ? ` What stands here is part of something another player built: leave it, or ask them.` : ''));
            else
                log(bot, `No more ${blockType} nearby to collect.`);
            break;
        }
        const block = blocks[0];
        await bot.tool.equipForBlock(block);
        if (isLiquid) {
            const bucket = bot.inventory.findInventoryItem('bucket');
            if (!bucket) {
                log(bot, `Don't have bucket to harvest ${blockType}.`);
                return false;
            }
            await bot.equip(bucket, 'hand');
        }
        const itemId = bot.heldItem ? bot.heldItem.type : null
        if (!block.canHarvest(itemId)) {
            log(bot, `Don't have right tools to harvest ${blockType}.`);
            return false;
        }
        const dropIds = dropsOf(block), hadDrops = countOf(bot, dropIds);
        // one more fits on a stack it already has, even with no empty slot
        const stacks = () => bot.inventory.items().some(i => dropIds.includes(i.type) && i.count < i.stackSize);
        if (!isLiquid && bot.inventory.emptySlotCount() === 0) {
            const buried = await dropJunk(bot);
            const least = !buried?.length && !stacks() && bot.inventory.items().map(i => [i, bagWorth(bot.inventory.items(), i)]).filter(([, w]) => w <= 1).sort((a, b) => a[1] - b[1] || a[0].count - b[0].count)[0]?.[0];
            if (buried?.length) log(bot, `Bag was full, buried: ${buried.join(', ')}.`);
            else if (least) { await bot.tossStack(least).catch(() => {}); log(bot, `Bag was full: threw out ${least.count} ${least.name}.`); }
            else if (!stacks()) {
                log(bot, `Your bag is full, with no junk to bury here. Put things in a chest or !discard something you don't need, then try again.`);
                break;
            }
        }
        try {
            let success = false;
            if (isLiquid) {
                success = await useToolOnBlock(bot, 'bucket', block);
            }
            else if (mc.mustCollectManually(blockType) || bot.inventory.emptySlotCount() === 0) {
                await goToPosition(bot, block.position.x, block.position.y, block.position.z, 2);
                await bot.dig(block);
                await pickupNearbyItems(bot);
                success = true;
            }
            else {
                try { success = await collectOrGiveUp(bot, block); }
                catch (err) {
                    if (err?.name !== 'Timeout' || bot.interrupt_code) throw err;
                    // its own path finding gives up on anything far or awkward: walk there in stages first
                    await goToGoal(bot, new pf.goals.GoalNear(block.position.x, block.position.y, block.position.z, 2));
                    success = await collectOrGiveUp(bot, block);
                }
            }
            // blocks that always drop one thing: the item has to be in the bag to count
            if (success && dropIds.length === 1 && /_ore$|obsidian|_log$|ancient_debris/.test(block.name))
                success = await secureDrop(bot, block, dropIds, hadDrops);
            if (success) {
                collected++;
                if (wood && block.name !== blockType) others[block.name] = (others[block.name] ?? 0) + 1;
            }
            await autoLight(bot);
        }
        catch (err) {
            if (err.name === 'NoChests') {
                log(bot, `Failed to collect ${blockType}: Inventory full, no place to deposit.`);
                break;
            }
            else {
                log(bot, `Failed to collect ${blockType} at ${block.position}: ${err}.`);
                (exclude ??= []).push(block.position); // the same unreachable block was tried over and over
                if (++unreachable >= 4) break;
                i--;
                continue;
            }
        }
        
        if (bot.interrupt_code)
            break;  
    }
    const other = Object.values(others).reduce((n, c) => n + c, 0);
    if (other) log(bot, `Collected ${[...(collected > other ? [[blockType, collected - other]] : []), ...Object.entries(others)].map(([name, n]) => `${n} ${name}`).join(', ')} (the closest trees; any wood works in recipes).`);
    else log(bot, `Collected ${collected} ${blockType}.`);
    return collected > 0;
}

// Walk onto a dropped item without digging. goToGoal picks its own movements, so "no digging" was ignored here and bots tunneled
// to items, buried junk included. Returns true when the item is gone (picked up).
async function walkToItem(bot, item, canDig = false) {
    const movements = new pf.Movements(bot);
    movements.canDig = canDig;
    bot.pathfinder.setMovements(movements);
    let timer;
    const limit = new Promise(resolve => { timer = setTimeout(resolve, 7000); });
    // a drop falling into a cave was followed in mid-air, over the edge at a sprint: let it land, then walk to that spot
    for (let y = null, t = 0; t < 30 && bot.entities[item.id] && y !== item.position.y; t++) { y = item.position.y; await new Promise(r => setTimeout(r, 100)); }
    if (!bot.entities[item.id]) { clearTimeout(timer); return true; }
    const to = item.position.clone();
    if (to.y < bot.entity.position.y - 3) { movements.allowParkour = false; movements.allowSprinting = false; }
    const walk = bot.pathfinder.goto(new pf.goals.GoalNear(to.x, to.y, to.z, 1)).then(() => Math.abs(item.position.y - bot.entity.position.y) < 2 && bot.pathfinder.goto(new pf.goals.GoalFollow(item, 0))).catch(() => {});
    await Promise.race([walk, limit]);
    clearTimeout(timer);
    bot.pathfinder.setGoal(null);
    for (let t = 0; t < 6 && bot.entities[item.id]; t++) await new Promise(r => setTimeout(r, 100));
    return !bot.entities[item.id];
}

const dropsOf = block => (block.drops || []).map(d => typeof d === 'object' ? d.drop?.id ?? d.drop : d);
const countOf = (bot, ids) => bot.inventory.items().filter(i => ids.includes(i.type)).reduce((n, i) => n + i.count, 0);

// "Collected 2 obsidian" used to mean 2 blocks broken, with both left lying there: get the drop, or say it was lost
async function secureDrop(bot, block, ids, before) {
    for (let t = 0; t < 6 && countOf(bot, ids) <= before; t++) await new Promise(r => setTimeout(r, 100));
    for (const canDig of [false, true]) {
        if (countOf(bot, ids) > before || bot.interrupt_code) break;
        const drops = Object.values(bot.entities).filter(e => e.name === 'item' && ids.includes(e.getDroppedItem?.()?.type) && e.position.distanceTo(block.position) < 7);
        for (const e of drops) if (!bot.interrupt_code) await walkToItem(bot, e, canDig);
    }
    if (countOf(bot, ids) > before) return true;
    log(bot, `Broke ${block.name} at ${block.position}, but its drop was lost or out of reach.`);
    return false;
}

const lootWorth = i => /horse_armor/.test(i.name) ? 1 : /netherite|diamond|golden_apple|ender|blaze|obsidian|totem/.test(i.name) ? 3 :
    /^(raw_)?iron(?!_nugget)|gold(?!en_(hoe|shovel|axe))|_(helmet|chestplate|leggings|boots|sword|pickaxe)$|flint_and_steel|fire_charge|bucket/.test(i.name) ? 2 : isMeal(i) ? 1.5 : 1;
const isMeal = i => /^(cooked_.*|bread|baked_potato|golden_carrot)$/.test(i.name);
// What a stack in the bag is worth when loot needs its place. Tools, food, wood, building blocks and light stay.
function bagWorth(bag, i) {
    const n = bag.filter(o => o.name === i.name && (o.count > i.count || (o.count === i.count && o.slot < i.slot))).length; // bigger stacks of the same
    if (/^(cobblestone|cobbled_deepslate|dirt|netherrack|stone)$/.test(i.name)) return n || i.count < 16 ? 0 : 2.5;
    if (/_(pickaxe|sword|axe|shovel|bed)$|^(shield|bow|arrow|crafting_table|furnace|stick|coal|charcoal|torch|flint)$|_(log|planks)$/.test(i.name)) return n > 1 ? 1 : 2.5;
    return isMeal(i) ? 2.5 : lootWorth(i);
}

export async function lootChest(bot, pos) {
    /**
     * Go to a chest and take everything useful out of it.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {Vec3} pos, the position of the chest.
     * @returns {Promise<boolean>} true if the chest was opened.
     **/
    let timer;
    const limit = new Promise(resolve => { timer = setTimeout(() => resolve('late'), 30000); });
    await Promise.race([goToPosition(bot, pos.x, pos.y, pos.z, 2).catch(() => {}), limit]);
    clearTimeout(timer);
    bot.pathfinder.setGoal(null);
    const block = bot.blockAt(pos);
    const chest = block?.name === 'chest' ? block : bot.nearestEntity(e => e.name === 'chest_minecart' && e.position.distanceTo(pos) < 2);
    if (!chest) return false;
    if (chest !== block) {
        if (bot.entity.position.distanceTo(chest.position) > 4) { log(bot, `Could not get close enough to the chest minecart at ${pos}.`); return false; }
    }
    else if (!canReach(bot, chest)) return false;
    else await clearLid(bot, chest);
    const box = await Promise.race([bot.openContainer(chest), new Promise(r => setTimeout(() => r(null), 5000))]);
    if (!box) { log(bot, `The chest at ${pos} would not open.`); return false; }
    const took = [], left = [];
    // swap: junk goes into the chest. The leader left an ender pearl in a stronghold because its bag was full of gravel
    // bot.inventory stands still while a chest is open: it said "full" after the junk had gone in, and golden apples stayed behind. Ask the window.
    const room = () => { let n = 0; for (let i = box.inventoryStart; i < box.inventoryEnd; i++) if (!box.slots[i]) n++; return n; };
    const loot = box.containerItems();
    for (const [name, n] of junkList(bot)) {
        if (bot.interrupt_code || room() > loot.length + 4) break;
        try { await box.deposit(bot.registry.itemsByName[name].id, null, n); } catch { break; /* chest is full */ }
    }
    const swapped = [];
    for (const item of loot.sort((a, b) => lootWorth(b) - lootWorth(a))) {
        // flint makes the portal lighter, so it is loot even though it is junk in the bag
        if (isJunkItem(item.name) && item.name !== 'flint') continue;
        try {
            if (bot.interrupt_code) throw new Error('stopped');
            if (!room()) { // swap the least useful stack for it: golden apples and iron leggings were left behind over wheat and wool
                const out = box.items().map(i => [i, bagWorth(box.items(), i)]).filter(([, w]) => w < lootWorth(item)).sort((a, b) => a[1] - b[1] || a[0].count - b[0].count)[0]?.[0];
                if (!out) throw new Error('full');
                await box.deposit(out.type, null, out.count);
                if (!room()) throw new Error('full');
                swapped.push(`${out.count} ${out.name}`);
            }
            // the library checks bot.inventory too before it lets anything out of the chest, and that stands still meanwhile: bring it up to date
            for (let i = box.inventoryStart; i < box.inventoryEnd; i++) bot.inventory.slots[i - box.inventoryStart + bot.inventory.inventoryStart] = box.slots[i];
            await box.withdraw(item.type, null, item.count);
            took.push(`${item.count} ${item.name}`);
        } catch { left.push(`${item.count} ${item.name}`); }
    }
    await box.close();
    if (!left.some(l => lootWorth({ name: l.split(' ')[1] }) >= 2)) markChest(bot, pos, 'opened'); // what still lies there is not worth another trip
    log(bot, `Looted the chest at ${pos}: ${took.join(', ') || 'nothing useful'}.${left.length ? ` No room for: ${left.join(', ')}.` : ''}${swapped.length ? ` Left in the chest to make room: ${swapped.join(', ')}.` : ''}`);
    return true;
}

export async function recoverGear(bot, gear) {
    /**
     * Pick up the valuable things around, best first, and throw junk away for them when the bag is full.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {Function} gear, returns the item entities worth having.
     * @returns {Promise<boolean>} true if nothing of it is left.
     **/
    const tries = new Map(), worth = e => lootWorth(e.getDroppedItem() ?? { name: '' }), got = [];
    const next = () => gear().filter(e => (tries.get(e.id) ?? 0) < 3).sort((a, b) => worth(b) - worth(a) || a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position))[0];
    const t0 = Date.now();
    for (let e = next(); e && !bot.interrupt_code && Date.now() - t0 < 60000; e = next()) {
        tries.set(e.id, (tries.get(e.id) ?? 0) + 1);
        const item = e.getDroppedItem(), name = item?.name ?? 'item';
        // room for all of it at once, thrown to the far side, so it is not picked straight up again
        for (let need = Math.min(gear().length, 8); bot.inventory.emptySlotCount() < need;) {
            const bag = bot.inventory.items(), out = bag.map(i => [i, bagWorth(bag, i)]).filter(([, w]) => w < worth(e)).sort((a, b) => a[1] - b[1] || a[0].count - b[0].count)[0]?.[0];
            if (!out || bot.interrupt_code) break;
            const me = bot.entity.position;
            await bot.lookAt(me.plus(me.minus(e.position)).offset(0, 1.6, 0), true);
            try { await bot.tossStack(out); } catch { break; }
        }
        // solo_3 had walled itself in next to 12 blaze powder and could not get out to them without digging
        if (await walkToItem(bot, e) || (!bot.interrupt_code && await walkToItem(bot, e, true))) got.push(name);
    }
    const left = gear().map(e => e.getDroppedItem()?.name);
    // it kept "gear in the nether at ..." in its notes after it had everything, and walked 10 minutes toward it
    log(bot, `Got your things back: ${got.join(', ') || 'nothing'}.${left.length ? ` Still on the ground: ${left.join(', ')}.` : ' That was all of it: no gear of yours lies anywhere else, so remove every older note about lost gear from your memory.'}`);
    return !left.length;
}

export async function pickupNearbyItems(bot) {
    /**
     * Pick up all nearby items.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @returns {Promise<boolean>} true if the items were picked up, false otherwise.
     * @example
     * await skills.pickupNearbyItems(bot);
     **/
    const distance = 8;
    const tried = new Set();
    const getNearestItem = bot => bot.nearestEntity(entity => entity.name === 'item' && !tried.has(entity.id) && !isBuried(entity) && bot.entity.position.distanceTo(entity.position) < distance);
    let nearestItem = getNearestItem(bot);
    let pickedUp = 0;
    while (nearestItem && !bot.interrupt_code) {
        tried.add(nearestItem.id);
        if (await walkToItem(bot, nearestItem)) pickedUp++;
        nearestItem = getNearestItem(bot);
    }
    log(bot, `Picked up ${pickedUp} items.`);
    return true;
}


export async function breakBlockAt(bot, x, y, z) {
    /**
     * Break the block at the given position. Will use the bot's equipped item.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {number} x, the x coordinate of the block to break.
     * @param {number} y, the y coordinate of the block to break.
     * @param {number} z, the z coordinate of the block to break.
     * @returns {Promise<boolean>} true if the block was broken, false otherwise.
     * @example
     * let position = world.getPosition(bot);
     * await skills.breakBlockAt(bot, position.x, position.y - 1, position.x);
     **/
    if (x == null || y == null || z == null) throw new Error('Invalid position to break block at.');
    let block = bot.blockAt(Vec3(x, y, z));
    if (PROTECTED.test(block.name)) {
        log(bot, `Won't break ${block.name} at ${block.position} (protected).`);
        return false;
    }
    if (block.name !== 'air' && block.name !== 'water' && block.name !== 'lava') {
        if (bot.modes.isOn('cheat')) {
            if (useDelay) { await new Promise(resolve => setTimeout(resolve, blockPlaceDelay)); }
            let msg = '/setblock ' + Math.floor(x) + ' ' + Math.floor(y) + ' ' + Math.floor(z) + ' air';
            bot.chat(msg);
            log(bot, `Used /setblock to break block at ${x}, ${y}, ${z}.`);
            return true;
        }

        if (bot.entity.position.distanceTo(block.position) > 4.5) {
            let pos = block.position;
            let movements = new pf.Movements(bot);
            movements.canPlaceOn = false;
            movements.allow1by1towers = false;
            bot.pathfinder.setMovements(movements);
            await goToGoal(bot, new pf.goals.GoalNear(pos.x, pos.y, pos.z, 4));
        }
        if (bot.game.gameMode !== 'creative') {
            await bot.tool.equipForBlock(block);
            const itemId = bot.heldItem ? bot.heldItem.type : null
            if (!canBreak(bot, block)) {
                log(bot, `Don't have right tools to break ${block.name}.`);
                return false;
            }
        }
        await bot.dig(block, true);
        log(bot, `Broke ${block.name} at x:${x.toFixed(1)}, y:${y.toFixed(1)}, z:${z.toFixed(1)}.`);
    }
    else {
        log(bot, `Skipping block at x:${x.toFixed(1)}, y:${y.toFixed(1)}, z:${z.toFixed(1)} because it is ${block.name}.`);
        return false;
    }
    return true;
}


export async function placeBlock(bot, blockType, x, y, z, placeOn='bottom', dontCheat=false) {
    /**
     * Place the given block type at the given position. It will build off from any adjacent blocks. Will fail if there is a block in the way or nothing to build off of.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} blockType, the type of block to place, which can be a block or item name.
     * @param {number} x, the x coordinate of the block to place.
     * @param {number} y, the y coordinate of the block to place.
     * @param {number} z, the z coordinate of the block to place.
     * @param {string} placeOn, the preferred side of the block to place on. Can be 'top', 'bottom', 'north', 'south', 'east', 'west', or 'side'. Defaults to bottom. Will place on first available side if not possible.
     * @param {boolean} dontCheat, overrides cheat mode to place the block normally. Defaults to false.
     * @returns {Promise<boolean>} true if the block was placed, false otherwise.
     * @example
     * let p = world.getPosition(bot);
     * await skills.placeBlock(bot, "oak_log", p.x + 2, p.y, p.x);
     * await skills.placeBlock(bot, "torch", p.x + 1, p.y, p.x, 'side');
     **/
    const target_dest = new Vec3(Math.floor(x), Math.floor(y), Math.floor(z));

    if (blockType === 'air') {
        log(bot, `Placing air (removing block) at ${target_dest}.`);
        return await breakBlockAt(bot, x, y, z);
    }

    if (bot.modes.isOn('cheat') && !dontCheat) {
        if (bot.restrict_to_inventory) {
            let block = bot.inventory.findInventoryItem(blockType);
            if (!block) {
                log(bot, `Cannot place ${blockType}, you are restricted to your current inventory.`);
                return false;
            }
        }

        // invert the facing direction
        let face = placeOn === 'north' ? 'south' : placeOn === 'south' ? 'north' : placeOn === 'east' ? 'west' : 'east';
        if (blockType.includes('torch') && placeOn !== 'bottom') {
            // insert wall_ before torch
            blockType = blockType.replace('torch', 'wall_torch');
            if (placeOn !== 'side' && placeOn !== 'top') {
                blockType += `[facing=${face}]`;
            }
        }
        if (blockType.includes('button') || blockType === 'lever') {
            if (placeOn === 'top') {
                blockType += `[face=ceiling]`;
            }
            else if (placeOn === 'bottom') {
                blockType += `[face=floor]`;
            }
            else {
                blockType += `[facing=${face}]`;
            }
        }
        if (blockType === 'ladder' || blockType === 'repeater' || blockType === 'comparator') {
            blockType += `[facing=${face}]`;
        }
        if (blockType.includes('stairs')) {
            blockType += `[facing=${face}]`;
        }
        if (useDelay) { await new Promise(resolve => setTimeout(resolve, blockPlaceDelay)); }
        let msg = '/setblock ' + Math.floor(x) + ' ' + Math.floor(y) + ' ' + Math.floor(z) + ' ' + blockType;
        bot.chat(msg);
        if (blockType.includes('door'))
            if (useDelay) { await new Promise(resolve => setTimeout(resolve, blockPlaceDelay)); }
            bot.chat('/setblock ' + Math.floor(x) + ' ' + Math.floor(y+1) + ' ' + Math.floor(z) + ' ' + blockType + '[half=upper]');
        if (blockType.includes('bed'))
            if (useDelay) { await new Promise(resolve => setTimeout(resolve, blockPlaceDelay)); }
            bot.chat('/setblock ' + Math.floor(x) + ' ' + Math.floor(y) + ' ' + Math.floor(z-1) + ' ' + blockType + '[part=head]');
        log(bot, `Used /setblock to place ${blockType} at ${target_dest}.`);
        return true;
    }

    let item_name = blockType;
    if (item_name == "redstone_wire")
        item_name = "redstone";
    else if (item_name === 'water') {
        item_name = 'water_bucket';
    }
    else if (item_name === 'lava') {
        item_name = 'lava_bucket';
    }
    let block_item = bot.inventory.findInventoryItem(item_name);
    if (!block_item && bot.game.gameMode === 'creative' && !bot.restrict_to_inventory) {
        await bot.creative.setInventorySlot(36, mc.makeItem(item_name, 1)); // 36 is first hotbar slot
        block_item = bot.inventory.findInventoryItem(item_name);
    }
    if (!block_item) {
        log(bot, `Don't have any ${item_name} to place.`);
        return false;
    }

    const targetBlock = bot.blockAt(target_dest);
    if (targetBlock.name === blockType || (targetBlock.name === 'grass_block' && blockType === 'dirt')) {
        log(bot, `${blockType} already at ${targetBlock.position}.`);
        return false;
    }
    if (PROTECTED.test(targetBlock.name)) {
        log(bot, `Won't replace ${targetBlock.name} at ${targetBlock.position} (protected). Build around it.`);
        return false;
    }
    const empty_blocks = ['air', 'water', 'lava', 'grass', 'short_grass', 'tall_grass', 'snow', 'dead_bush', 'fern'];
    if (!empty_blocks.includes(targetBlock.name)) {
        log(bot, `${targetBlock.name} in the way at ${targetBlock.position}.`);
        const removed = await breakBlockAt(bot, x, y, z);
        if (!removed) {
            log(bot, `Cannot place ${blockType} at ${targetBlock.position}: block in the way.`);
            return false;
        }
        await new Promise(resolve => setTimeout(resolve, 200)); // wait for block to break
    }
    // get the buildoffblock and facevec based on whichever adjacent block is not empty
    let buildOffBlock = null;
    let faceVec = null;
    const dir_map = {
        'top': Vec3(0, 1, 0),
        'bottom': Vec3(0, -1, 0),
        'north': Vec3(0, 0, -1),
        'south': Vec3(0, 0, 1),
        'east': Vec3(1, 0, 0),
        'west': Vec3(-1, 0, 0),
    }
    let dirs = [];
    if (placeOn === 'side') {
        dirs.push(dir_map['north'], dir_map['south'], dir_map['east'], dir_map['west']);
    }
    else if (dir_map[placeOn] !== undefined) {
        dirs.push(dir_map[placeOn]);
    }
    else {
        dirs.push(dir_map['bottom']);
        log(bot, `Unknown placeOn value "${placeOn}". Defaulting to bottom.`);
    }
    dirs.push(...Object.values(dir_map).filter(d => !dirs.includes(d)));

    for (let d of dirs) {
        const block = bot.blockAt(target_dest.plus(d));
        if (!empty_blocks.includes(block.name)) {
            buildOffBlock = block;
            faceVec = new Vec3(-d.x, -d.y, -d.z); // invert
            break;
        }
    }
    if (!buildOffBlock) {
        log(bot, `Cannot place ${blockType} at ${targetBlock.position}: nothing to place on.`);
        return false;
    }

    const pos = bot.entity.position;
    const pos_above = pos.plus(Vec3(0,1,0));
    const dont_move_for = ['torch', 'redstone_torch', 'redstone', 'lever', 'button', 'rail', 'detector_rail', 
        'powered_rail', 'activator_rail', 'tripwire_hook', 'tripwire', 'water_bucket', 'string'];
    if (!dont_move_for.includes(item_name) && (pos.distanceTo(targetBlock.position) < 1.1 || pos_above.distanceTo(targetBlock.position) < 1.1)) {
        // too close
        let goal = new pf.goals.GoalNear(targetBlock.position.x, targetBlock.position.y, targetBlock.position.z, 2);
        let inverted_goal = new pf.goals.GoalInvert(goal);
        bot.pathfinder.setMovements(new pf.Movements(bot));
        await bot.pathfinder.goto(inverted_goal);
    }
    if (bot.entity.position.distanceTo(targetBlock.position) > 4.5) {
        // too far
        let pos = targetBlock.position;
        let movements = new pf.Movements(bot);
        bot.pathfinder.setMovements(movements);
        await goToGoal(bot, new pf.goals.GoalNear(pos.x, pos.y, pos.z, 4));
    }

    // will throw error if an entity is in the way, and sometimes even if the block was placed
    try {
        if (item_name.includes('bucket')) {
            await useToolOnBlock(bot, item_name, buildOffBlock);
        }
        else {
            await bot.equip(block_item, 'hand');
            await bot.lookAt(buildOffBlock.position.offset(0.5, 0.5, 0.5));
            await bot.placeBlock(buildOffBlock, faceVec);
            log(bot, `Placed ${blockType} at ${target_dest}.`);
            if (blockType === 'chest') markChest(bot, target_dest, 'own');
            await new Promise(resolve => setTimeout(resolve, 200));
            return true;
        }
    } catch (err) {
        log(bot, `Failed to place ${blockType} at ${target_dest}.`);
        return false;
    }
}

export async function equip(bot, itemName) {
    /**
     * Equip the given item to the proper body part, like tools or armor.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} itemName, the item or block name to equip.
     * @returns {Promise<boolean>} true if the item was equipped, false otherwise.
     * @example
     * await skills.equip(bot, "iron_pickaxe");
     **/
    if (itemName === 'hand') {
        await bot.unequip('hand');
        log(bot, `Unequipped hand.`);
        return true;
    }
    let item = bot.inventory.slots.find(slot => slot && slot.name === itemName);
    if (!item) {
        if (bot.game.gameMode === "creative") {
            await bot.creative.setInventorySlot(36, mc.makeItem(itemName, 1));
            item = bot.inventory.findInventoryItem(itemName);
        }
        else {
            log(bot, `You do not have any ${itemName} to equip.`);
            return false;
        }
    }
    if (itemName.includes('leggings')) {
        await bot.equip(item, 'legs');
    }
    else if (itemName.includes('boots')) {
        await bot.equip(item, 'feet');
    }
    else if (itemName.includes('helmet')) {
        await bot.equip(item, 'head');
    }
    else if (itemName.includes('chestplate') || itemName.includes('elytra')) {
        await bot.equip(item, 'torso');
    }
    else if (itemName.includes('shield')) {
        await bot.equip(item, 'off-hand');
    }
    else {
        await bot.equip(item, 'hand');
    }
    log(bot, `Equipped ${itemName}.`);
    return true;
}

export async function discard(bot, itemName, num=-1) {
    /**
     * Discard the given item.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} itemName, the item or block name to discard.
     * @param {number} num, the number of items to discard. Defaults to -1, which discards all items.
     * @returns {Promise<boolean>} true if the item was discarded, false otherwise.
     * @example
     * await skills.discard(bot, "oak_log");
     **/
    let discarded = 0;
    while (true) {
        let item = bot.inventory.findInventoryItem(itemName);
        if (!item) {
            break;
        }
        let to_discard = num === -1 ? item.count : Math.min(num - discarded, item.count);
        await bot.toss(item.type, null, to_discard);
        discarded += to_discard;
        if (num !== -1 && discarded >= num) {
            break;
        }
    }
    if (discarded === 0) {
        log(bot, `You do not have any ${itemName} to discard.`);
        return false;
    }
    log(bot, `Discarded ${discarded} ${itemName}.`);
    return true;
}

export async function putInChest(bot, itemName, num=-1) {
    /**
     * Put the given item in the nearest chest.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} itemName, the item or block name to put in the chest.
     * @param {number} num, the number of items to put in the chest. Defaults to -1, which puts all items.
     * @returns {Promise<boolean>} true if the item was put in the chest, false otherwise.
     * @example
     * await skills.putInChest(bot, "oak_log");
     **/
    let chest = world.getNearestBlock(bot, 'chest', 32);
    if (!chest) {
        log(bot, `Could not find a chest nearby.`);
        return false;
    }
    let item = bot.inventory.findInventoryItem(itemName);
    if (!item) {
        log(bot, `You do not have any ${itemName} to put in the chest.`);
        return false;
    }
    let to_put = num === -1 ? item.count : Math.min(num, item.count);
    await goToPosition(bot, chest.position.x, chest.position.y, chest.position.z, 2);
    if (!canReach(bot, chest)) return false;
    await clearLid(bot, chest);
    const chestContainer = await bot.openContainer(chest);
    await chestContainer.deposit(item.type, null, to_put);
    await chestContainer.close();
    log(bot, `Successfully put ${to_put} ${itemName} in the chest.`);
    return true;
}

export async function takeFromChest(bot, itemName, num=-1) {
    /**
     * Take the given item from the nearest chest, potentially from multiple slots.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} itemName, the item or block name to take from the chest.
     * @param {number} num, the number of items to take from the chest. Defaults to -1, which takes all items.
     * @returns {Promise<boolean>} true if the item was taken from the chest, false otherwise.
     * @example
     * await skills.takeFromChest(bot, "oak_log");
     * **/
    let chest = nearestOf(bot, 'chest', 32); // another player's only when a player asks for it
    if (!chest) {
        log(bot, bot.claims?.on() ? 'Could not find a chest of yours nearby. Chests of other players are theirs: ask first.' : 'Could not find a chest nearby.');
        return false;
    }
    await goToPosition(bot, chest.position.x, chest.position.y, chest.position.z, 2);
    if (!canReach(bot, chest)) return false;
    await clearLid(bot, chest);
    const chestContainer = await bot.openContainer(chest);
    
    // Find all matching items in the chest
    let matchingItems = chestContainer.containerItems().filter(item => item.name === itemName);
    if (matchingItems.length === 0) {
        log(bot, `Could not find any ${itemName} in the chest.`);
        await chestContainer.close();
        return false;
    }
    
    let totalAvailable = matchingItems.reduce((sum, item) => sum + item.count, 0);
    let remaining = num === -1 ? totalAvailable : Math.min(num, totalAvailable);
    let totalTaken = 0;
    
    // Take items from each slot until we've taken enough or run out
    for (const item of matchingItems) {
        if (remaining <= 0) break;
        
        let toTakeFromSlot = Math.min(remaining, item.count);
        await chestContainer.withdraw(item.type, null, toTakeFromSlot);
        
        totalTaken += toTakeFromSlot;
        remaining -= toTakeFromSlot;
    }
    
    await chestContainer.close();
    log(bot, `Successfully took ${totalTaken} ${itemName} from the chest.`);
    return totalTaken > 0;
}

export async function viewChest(bot) {
    /**
     * View the contents of the nearest chest.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @returns {Promise<boolean>} true if the chest was viewed, false otherwise.
     * @example
     * await skills.viewChest(bot);
     * **/
    let chest = world.getNearestBlock(bot, 'chest', 32);
    if (!chest) {
        log(bot, `Could not find a chest nearby.`);
        return false;
    }
    await goToPosition(bot, chest.position.x, chest.position.y, chest.position.z, 2);
    if (!canReach(bot, chest)) return false;
    await clearLid(bot, chest);
    const chestContainer = await bot.openContainer(chest);
    let items = chestContainer.containerItems();
    if (items.length === 0) {
        markChest(bot, chest.position, 'opened');
        log(bot, `The chest is empty.`);
    }
    else {
        log(bot, `The chest contains:`);
        for (let item of items) {
            log(bot, `${item.count} ${item.name}`);
        }
    }
    await chestContainer.close();
    return true;
}

export async function consume(bot, itemName="") {
    /**
     * Eat/drink the given item.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} itemName, the item to eat/drink.
     * @returns {Promise<boolean>} true if the item was eaten, false otherwise.
     * @example
     * await skills.eat(bot, "apple");
     **/
    let item, name;
    if (itemName) {
        item = bot.inventory.findInventoryItem(itemName);
        name = itemName;
    }
    if (!item) {
        log(bot, `You do not have any ${name} to eat.`);
        return false;
    }
    await bot.equip(item, 'hand');
    await bot.consume();
    log(bot, `Consumed ${item.name}.`);
    return true;
}


export async function giveToPlayer(bot, itemType, username, num=1) {
    /**
     * Give one of the specified item to the specified player
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} itemType, the name of the item to give.
     * @param {string} username, the username of the player to give the item to.
     * @param {number} num, the number of items to give. Defaults to 1.
     * @returns {Promise<boolean>} true if the item was given, false otherwise.
     * @example
     * await skills.giveToPlayer(bot, "oak_log", "player1");
     **/
    if (bot.username === username) {
        log(bot, `You cannot give items to yourself.`);
        return false;
    }
    let player = bot.players[username].entity
    if (!player) {
        log(bot, `Could not find ${username}.`);
        return false;
    }
    await goToPlayer(bot, username, 3);
    // if we are 2 below the player
    log(bot, bot.entity.position.y, player.position.y);
    if (bot.entity.position.y < player.position.y - 1) {
        await goToPlayer(bot, username, 1);
    }
    // if we are too close, make some distance
    if (bot.entity.position.distanceTo(player.position) < 2) {
        let too_close = true;
        let start_moving_away = Date.now();
        await moveAwayFromEntity(bot, player, 2);
        while (too_close && !bot.interrupt_code) {
            await new Promise(resolve => setTimeout(resolve, 500));
            too_close = bot.entity.position.distanceTo(player.position) < 5;
            if (too_close) {
                await moveAwayFromEntity(bot, player, 5);
            }
            if (Date.now() - start_moving_away > 3000) {
                break;
            }
        }
        if (too_close) {
            log(bot, `Failed to give ${itemType} to ${username}, too close.`);
            return false;
        }
    }

    await bot.lookAt(player.position);
    if (await discard(bot, itemType, num)) {
        let given = false;
        bot.once('playerCollect', (collector, collected) => {
            console.log(collected.name);
            if (collector.username === username) {
                log(bot, `${username} received ${itemType}.`);
                given = true;
            }
        });
        let start = Date.now();
        while (!given && !bot.interrupt_code) {
            await new Promise(resolve => setTimeout(resolve, 500));
            if (given) {
                return true;
            }
            if (Date.now() - start > 3000) {
                break;
            }
        }
    }
    log(bot, `Failed to give ${itemType} to ${username}, it was never received.`);
    return false;
}

export async function goToGoal(bot, goal) {
    /**
     * Navigate to the given goal. Use doors and attempt minimally destructive movements.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {pf.goals.Goal} goal, the goal to navigate to.
     **/

    const nonDestructiveMovements = new pf.Movements(bot);
    const dontBreakBlocks = ['glass', 'glass_pane'];
    for (let block of dontBreakBlocks) {
        nonDestructiveMovements.blocksCantBreak.add(mc.getBlockId(block));
    }
    nonDestructiveMovements.placeCost = 2;
    nonDestructiveMovements.digCost = 10;

    const destructiveMovements = new pf.Movements(bot);
    for (const block of Object.values(bot.registry.blocksByName)) {
        if (!PROTECTED.test(block.name)) continue;
        nonDestructiveMovements.blocksCantBreak.add(block.id);
        destructiveMovements.blocksCantBreak.add(block.id);
    }

    let final_movements = destructiveMovements;

    const pathfind_timeout = 1000 * Number(process.env.WARP || 1); // search time is real CPU work, so it doesn't shrink in fast mode
    let dug;
    const eager = Object.create(goal), cheapest = goal;
    eager.heuristic = node => 5 * cheapest.heuristic(node);
    // getPathTo only thinks for one tick (40 ms); this one may take a little longer, as it is the last way out
    // a dungeon is 4 high: through the ceiling is a fall of 5, one heart, and at 3 blocks it dug around in the rock above until time was up
    const bold = new pf.Movements(bot);
    bold.blocksCantBreak = destructiveMovements.blocksCantBreak;
    if (bot.health > 12) bold.maxDropDown = 6;
    const leanSearch = () => bot.pathfinder.getPathFromTo(bold, bot.entity.position, eager, { timeout: 600, tickTimeout: 600 }).next().value.result.status === 'success';
    if (await bot.pathfinder.getPathTo(nonDestructiveMovements, goal, pathfind_timeout).status === 'success') {
        final_movements = nonDestructiveMovements;
        log(bot, `Found non-destructive path.`);
    }
    else if ((dug = bot.pathfinder.getPathTo(destructiveMovements, goal, pathfind_timeout)).status === 'success') {
        log(bot, `Found destructive path.`);
    }
    else if (dug.status !== 'noPath' && leanSearch()) {
        // Looking for the cheapest way it first tried every walk around, and ran out of time 8 blocks above a chest. Leaning hard toward
        // the goal finds a way that is good enough: the same digging and falling rules, just not the shortest.
        log(bot, `Found destructive path.`);
        goal = eager;
        final_movements = bold;
    }
    else {
        // the path finder never digs a block that touches water, so a bot walled into a water column had no way out at all
        const wetMovements = new pf.Movements(bot);
        wetMovements.dontCreateFlow = false;
        for (const id of destructiveMovements.blocksCantBreak) wetMovements.blocksCantBreak.add(id);
        const sides = [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
        wetMovements.exclusionAreasBreak.push(b => sides.some(([x, y, z]) => bot.blockAt(b.position.offset(x, y, z), false)?.name === 'lava') ? 100 : 0);
        const p = bot.entity.position;
        const nearWater = [[0, 0, 0], [0, 1, 0], ...sides].some(([x, y, z]) => bot.blockAt(p.offset(x, y, z), false)?.name === 'water');
        // only when truly walled in: opening up water drowned bots that still had another way
        if (nearWater && dug.status === 'noPath' && dug.visitedNodes < 30 && bot.pathfinder.getPathTo(wetMovements, goal, pathfind_timeout).status !== 'noPath') {
            final_movements = wetMovements;
            log(bot, `Digging out through blocks next to water.`);
        }
        else if (dug.status === 'noPath' && dug.visitedNodes < 30 && await leavePerch(bot)) log(bot, `Was cut off high above the water, jumped in and swam out.`);
        else log(bot, `Path not found, but attempting to navigate anyway using destructive movements.`);
    }

    const doorCheckInterval = startDoorInterval(bot);

    bot.pathfinder.setMovements(final_movements);
    let last = null;
    const onPath = r => { last = r; };
    bot.on('path_update', onPath);
    try {
        // a far goal takes longer to plan than the path finder is given. It used to give up there ("took to long to decide path", the
        // most common failure of all): walk the part it did work out, and plan on from there
        for (let hop = 0, best = Infinity; ; hop++) {
            try { await bot.pathfinder.goto(goal); break; }
            catch (err) {
                const end = last?.path?.at(-1), here = bot.entity.position;
                if (err?.name !== 'Timeout' || bot.interrupt_code || hop >= 15 || !end || last.path.length < 4) throw err;
                const left = goal.heuristic(new Vec3(Math.floor(end.x), Math.floor(end.y), Math.floor(end.z)));
                if (!(left < best - 3)) throw err; // no closer than the last time: a dead end
                best = left;
                await bot.pathfinder.goto(new pf.goals.GoalNear(end.x, end.y, end.z, 1.5)).catch(() => {});
                if (bot.interrupt_code || bot.entity.position.distanceTo(here) < 3) throw err;
            }
        }
        clearInterval(doorCheckInterval);
        return true;
    } catch (err) {
        clearInterval(doorCheckInterval);
        // we need to catch so we can clean up the door check interval, then rethrow the error
        throw err;
    } finally { bot.removeListener('path_update', onPath); }
}

let _doorInterval = null;
function startDoorInterval(bot) {
    /**
     * Start helper interval that opens nearby doors if the bot is stuck.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @returns {number} the interval id.
     **/
    if (_doorInterval) {
        clearInterval(_doorInterval);
    }
    let prev_pos = bot.entity.position.clone();
    let prev_check = Date.now();
    let stuck_time = 0;


    const doorCheckInterval = setInterval(() => {
        const now = Date.now();
        if (bot.entity.position.distanceTo(prev_pos) >= 0.1) {
            stuck_time = 0;
        } else {
            stuck_time += now - prev_check;
        }
        
        if (stuck_time > 1200) {
            // shuffle positions so we're not always opening the same door
            const positions = [
                bot.entity.position.clone(),
                bot.entity.position.offset(0, 0, 1),
                bot.entity.position.offset(0, 0, -1), 
                bot.entity.position.offset(1, 0, 0),
                bot.entity.position.offset(-1, 0, 0),
            ]
            let elevated_positions = positions.map(position => position.offset(0, 1, 0));
            positions.push(...elevated_positions);
            positions.push(bot.entity.position.offset(0, 2, 0)); // above head
            positions.push(bot.entity.position.offset(0, -1, 0)); // below feet
            
            let currentIndex = positions.length;
            while (currentIndex != 0) {
                let randomIndex = Math.floor(Math.random() * currentIndex);
                currentIndex--;
                [positions[currentIndex], positions[randomIndex]] = [
                positions[randomIndex], positions[currentIndex]];
            }
            
            for (let position of positions) {
                let block = bot.blockAt(position);
                if (block && block.name &&
                    !block.name.includes('iron') &&
                    (block.name.includes('door') ||
                     block.name.includes('fence_gate') ||
                     block.name.includes('trapdoor'))) 
                {
                    bot.activateBlock(block);
                    break;
                }
            }
            stuck_time = 0;
        }
        prev_pos = bot.entity.position.clone();
        prev_check = now;
    }, 200);
    _doorInterval = doorCheckInterval;
    return doorCheckInterval;
}

// Far trips go through the rock under the lava sea: up in the open a bot in full iron lasted under five minutes (a brute, a ghast), while
// solo_15 lived down there for eight hours without a scratch. With a pickaxe that is about a block a second, and fortresses show through the rock.
export class GoalUnder extends pf.goals.Goal {
    constructor(x, z, r) { super(); Object.assign(this, { x: Math.floor(x), z: Math.floor(z), r }); }
    heuristic(n) { return Math.hypot(n.x - this.x, n.z - this.z) + Math.max(0, n.y - 22) + Math.max(0, 8 - n.y); }
    isEnd(n) { return n.y >= 6 && n.y <= 24 && Math.hypot(n.x - this.x, n.z - this.z) <= this.r; }
}
// Tunnel toward x, z until within reach. false: no way through from here, so walk.
async function tunnelTo(bot, x, z, reach = 24) {
    const inNether = () => String(bot.game?.dimension).includes('the_nether'), left = () => Math.hypot(x - bot.entity.position.x, z - bot.entity.position.z);
    if (!inNether() || left() < 48) return false;
    let best = left(), misses = 0;
    while (left() > reach && misses < 2 && !bot.interrupt_code && bot.health > 0 && inNether() && bot.inventory.items().some(i => i.name.endsWith('_pickaxe'))) {
        const p = bot.entity.position, step = Math.min(32, left()) / left();
        try { await goToGoal(bot, new GoalUnder(p.x + (x - p.x) * step, p.z + (z - p.z) * step, 5)); } catch { /* no progress counts below */ }
        if (left() < best - 8) { best = left(); misses = 0; } else misses++;
    }
    return left() <= reach;
}

export async function goToPosition(bot, x, y, z, min_distance=2) {
    /**
     * Navigate to the given position.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {number} x, the x coordinate to navigate to. If null, the bot's current x coordinate will be used.
     * @param {number} y, the y coordinate to navigate to. If null, the bot's current y coordinate will be used.
     * @param {number} z, the z coordinate to navigate to. If null, the bot's current z coordinate will be used.
     * @param {number} distance, the distance to keep from the position. Defaults to 2.
     * @returns {Promise<boolean>} true if the position was reached, false otherwise.
     * @example
     * let position = world.world.getNearestBlock(bot, "oak_log", 64).position;
     * await skills.goToPosition(bot, position.x, position.y, position.x + 20);
     **/
    if (x == null || y == null || z == null) {
        log(bot, `Missing coordinates, given x:${x} y:${y} z:${z}`);
        return false;
    }
    if (bot.modes.isOn('cheat')) {
        bot.chat('/tp @s ' + x + ' ' + y + ' ' + z);
        log(bot, `Teleported to ${x}, ${y}, ${z}.`);
        return true;
    }
    
    const checkDigProgress = () => {
        if (bot.targetDigBlock) {
            const targetBlock = bot.targetDigBlock;
            const itemId = bot.heldItem ? bot.heldItem.type : null;
            if (!canBreak(bot, targetBlock)) {
                log(bot, `Pathfinding stopped: Cannot break ${targetBlock.name} with current tools.`);
                bot.pathfinder.stop();
                bot.stopDigging();
            }
        }
    };
    
    const progressInterval = setInterval(checkDigProgress, 1000);
    
    try {
        await tunnelTo(bot, x, z);
        if (bot.interrupt_code) { clearInterval(progressInterval); return false; }
        await goToGoal(bot, new pf.goals.GoalNear(x, y, z, min_distance));
        clearInterval(progressInterval);
        const distance = bot.entity.position.distanceTo(new Vec3(x, y, z));
        if (distance <= min_distance+1) {
            log(bot, `You have reached at ${x}, ${y}, ${z}.`);
            return true;
        }
        else {
            log(bot, `Unable to reach ${x}, ${y}, ${z}, you are ${Math.round(distance)} blocks away.`);
            return false;
        }
    } catch (err) {
        log(bot, `Pathfinding stopped: ${err.message}.`);
        clearInterval(progressInterval);
        return false;
    }
}

export async function goToNearestBlock(bot, blockType,  min_distance=2, range=64) {
    /**
     * Navigate to the nearest block of the given type.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} blockType, the type of block to navigate to.
     * @param {number} min_distance, the distance to keep from the block. Defaults to 2.
     * @param {number} range, the range to look for the block. Defaults to 64.
     * @returns {Promise<boolean>} true if the block was reached, false otherwise.
     * @example
     * await skills.goToNearestBlock(bot, "oak_log", 64, 2);
     * **/
    const MAX_RANGE = 512;
    if (range > MAX_RANGE) {
        log(bot, `Maximum search range capped at ${MAX_RANGE}. `);
        range = MAX_RANGE;
    }
    const at = bot.entity.position.clone(), seen = Math.min(range, VIEW), wood = /_log$/.test(blockType) && !blockType.startsWith('stripped_');
    let blocks;
    if (blockType === 'water' || blockType === 'lava') {
        blocks = world.getNearestBlocksWhere(bot, block => block.name === blockType && block.metadata === 0, range, 200);
        if (blocks.length === 0) {
            log(bot, `Could not find any source ${blockType} in ${seen} blocks, looking for uncollectable flowing instead...`);
            blocks = world.getNearestBlocksWhere(bot, block => block.name === blockType, range, 200);
        }
    }
    else {
        // every recipe takes any wood: "no oak_log" with birch in view sent bots away from the trees they needed
        blocks = wood ? world.getNearestBlocksWhere(bot, b => /_log$/.test(b.name) && !b.name.startsWith('stripped_'), range, 400) : world.getNearestBlocks(bot, blockType, range, 200);
    }
    if (!blocks.length) {
        // the server only sends the chunks around a bot: "none in 256 blocks" was false, and a bot in a desert believed it for 2 hours
        log(bot, `Could not find any ${wood ? 'wood of any kind' : blockType} in ${seen} blocks.${range > seen ? ` You cannot see farther than about ${seen}.` : ''}${notedSearch(bot, wood ? 'wood' : blockType)}`);
        return false;
    }
    // The nearest block in a straight line is often far below or behind rock: 837 of 1834 walks to it failed in one run, and 374 of
    // those went for the very block that had just failed. So: one block per spot, the easiest walk first, and remember what failed.
    const spots = [];
    const effort = b => Math.hypot(b.position.x - at.x, b.position.z - at.z) + 3 * Math.abs(b.position.y - at.y) + (wood && b.name !== blockType ? 15 : 0);
    for (const b of blocks.sort((a, b) => effort(a) - effort(b))) if (!spots.some(s => s.position.distanceTo(b.position) < 10)) spots.push(b);
    const misses = bot.missedSpots = (bot.missedSpots ?? []).filter(m => Date.now() - m.t < 600000);
    const known = b => misses.some(m => m.pos.distanceTo(b.position) < 10 && m.from.distanceTo(at) < 24);
    const where = b => { const dy = Math.round(b.position.y - at.y); return `${b.position}, ${Math.round(Math.hypot(b.position.x - at.x, b.position.z - at.z))} blocks away${Math.abs(dy) > 5 ? ` and ${Math.abs(dy)} ${dy < 0 ? 'below' : 'above'} you` : ''}`; };
    const open = spots.filter(b => !known(b)), start = Date.now();
    for (const b of open.slice(0, 3)) {
        if (bot.interrupt_code || Date.now() - start > 60000) break;
        log(bot, `Found ${b.name} at ${b.position}${b.name !== blockType ? ' (any wood works in recipes)' : ''}. Navigating...`);
        if (await goToPosition(bot, b.position.x, b.position.y, b.position.z, min_distance)) return true;
        if (bot.interrupt_code) return false; // a reflex stopped the walk: that says nothing about the way there
        misses.push({ pos: b.position, from: at, t: Date.now() });
        log(bot, `Could not get to the ${b.name} at ${where(b)}.`);
    }
    if (!open.length) log(bot, `The only ${wood ? 'wood' : blockType} in sight is at ${where(spots[0])}, and you just failed to get there from here. Not trying again.`);
    log(bot, `${/_ore$|^stone$|deepslate/.test(blockType) ? 'Dig toward it with !digDown or a tunnel' : 'Try it from another side'}, or look elsewhere.${notedSearch(bot, wood ? 'wood' : blockType)}`);
    return false;
}

// Where a bot has already looked for something, so it stops walking in circles: solo_13 looked for a tree for 91 minutes between the same few spots.
function notedSearch(bot, what) {
    const all = bot.searched ??= {}, list = all[what] ??= [], p = bot.entity.position;
    const looked = Object.entries(HEADINGS).filter(([, [x, z]]) => list.some(s => Math.hypot(p.x + x * VIEW - s.x, p.z + z * VIEW - s.z) < 70)).map(([name]) => name);
    const fresh = Object.keys(HEADINGS).filter(name => !looked.includes(name));
    if (!list.some(s => Math.hypot(p.x - s.x, p.z - s.z) < 24)) list.push({ x: Math.round(p.x), z: Math.round(p.z) });
    if (list.length > 60) list.shift();
    if (!looked.length) return ` Not looked yet from here: any direction. Use !travel.`;
    return ` You already looked for ${what} ${VIEW} blocks ${looked.join(' and ')} of here without luck.${fresh.length ? ` Not looked yet: ${fresh.join(', ')}.` : ` All four sides are done: !travel ${2 * VIEW} blocks or more in one direction.`}`;
}

export async function goToNearestEntity(bot, entityType, min_distance=2, range=64) {
    /**
     * Navigate to the nearest entity of the given type.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} entityType, the type of entity to navigate to.
     * @param {number} min_distance, the distance to keep from the entity. Defaults to 2.
     * @param {number} range, the range to look for the entity. Defaults to 64.
     * @returns {Promise<boolean>} true if the entity was reached, false otherwise.
     **/
    let entity = world.getNearestEntityWhere(bot, entity => entity.name === entityType, range);
    if (!entity) {
        const meat = FOOD_ANIMALS.includes(entityType), other = meat && world.getNearestEntityWhere(bot, e => FOOD_ANIMALS.includes(e.name), range);
        if (other) log(bot, `No ${entityType} in sight, but there is a ${other.name} at ${other.position.floored()}: that is food too.`);
        else log(bot, `Could not find any ${meat ? 'animal to eat' : entityType} in ${Math.min(range, VIEW)} blocks.${range > VIEW ? ` You cannot see farther than about ${VIEW}.` : ''}${notedSearch(bot, meat ? 'animals' : entityType)}`);
        return false;
    }
    let distance = bot.entity.position.distanceTo(entity.position);
    log(bot, `Found ${entityType} ${distance} blocks away.`);
    await goToPosition(bot, entity.position.x, entity.position.y, entity.position.z, min_distance);
    return true;
}

export async function goToPlayer(bot, username, distance=3) {
    /**
     * Navigate to the given player.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} username, the username of the player to navigate to.
     * @param {number} distance, the goal distance to the player.
     * @returns {Promise<boolean>} true if the player was found, false otherwise.
     * @example
     * await skills.goToPlayer(bot, "player");
     **/
    if (bot.username === username) {
        log(bot, `You are already at ${username}.`);
        return true;
    }
    if (bot.modes.isOn('cheat')) {
        bot.chat('/tp @s ' + username);
        log(bot, `Teleported to ${username}.`);
        return true;
    }

    bot.modes.pause('self_defense');
    bot.modes.pause('cowardice');
    let player = bot.players[username].entity
    if (!player) {
        log(bot, `Could not find ${username}.`);
        return false;
    }

    distance = Math.max(distance, 0.5);
    const goal = new pf.goals.GoalFollow(player, distance);

    await goToGoal(bot, goal, true);

    log(bot, `You have reached ${username}.`);
}


export async function followPlayer(bot, username, distance=4) {
    /**
     * Follow the given player endlessly. Will not return until the code is manually stopped.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} username, the username of the player to follow.
     * @returns {Promise<boolean>} true if the player was found, false otherwise.
     * @example
     * await skills.followPlayer(bot, "player");
     **/
    let player = bot.players[username].entity
    if (!player)
        return false;

    const move = new pf.Movements(bot);
    move.digCost = 10;
    bot.pathfinder.setMovements(move);
    let doorCheckInterval = startDoorInterval(bot);

    bot.pathfinder.setGoal(new pf.goals.GoalFollow(player, distance), true);
    log(bot, `You are now actively following player ${username}.`);


    while (!bot.interrupt_code) {
        await new Promise(resolve => setTimeout(resolve, 500));
        // in cheat mode, if the distance is too far, teleport to the player
        const distance_from_player = bot.entity.position.distanceTo(player.position);

        const teleport_distance = 100;
        const ignore_modes_distance = 30; 
        const nearby_distance = distance + 2;

        if (distance_from_player > teleport_distance && bot.modes.isOn('cheat')) {
            // teleport with cheat mode
            await goToPlayer(bot, username);
        }
        else if (distance_from_player > ignore_modes_distance) {
            // these modes slow down the bot, and we want to catch up
            bot.modes.pause('item_collecting');
            bot.modes.pause('hunting');
            bot.modes.pause('torch_placing');
        }
        else if (distance_from_player <= ignore_modes_distance) {
            bot.modes.unpause('item_collecting');
            bot.modes.unpause('hunting');
            bot.modes.unpause('torch_placing');
        }

        if (distance_from_player <= nearby_distance) {
            clearInterval(doorCheckInterval);
            doorCheckInterval = null;
            bot.modes.pause('unstuck');
            bot.modes.pause('elbow_room');
        }
        else {
            if (!doorCheckInterval) {
                doorCheckInterval = startDoorInterval(bot);
            }
            bot.modes.unpause('unstuck');
            bot.modes.unpause('elbow_room');
        }
    }
    clearInterval(doorCheckInterval);
    return true;
}


const VIEW = 100; // blocks a bot can see with the server's view distance of 6 chunks
const FOOD_ANIMALS = ['cow', 'pig', 'sheep', 'chicken', 'rabbit', 'mooshroom'];
const HEADINGS = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };

export async function travel(bot, direction, distance=200) {
    /**
     * Walk a long way in one direction in short hops, stopping early when trees or animals come into view.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} direction, north, south, east or west.
     * @param {number} distance, how many blocks to go.
     * @returns {Promise<boolean>} true if it got somewhere, false otherwise.
     * @example
     * await skills.travel(bot, "east", 200);
     **/
    const head = HEADINGS[String(direction).toLowerCase()];
    if (!head) {
        log(bot, `Unknown direction ${direction}. Use north, south, east or west.`);
        return false;
    }
    const start = bot.entity.position.clone();
    const gone = () => (bot.entity.position.x - start.x) * head[0] + (bot.entity.position.z - start.z) * head[1];
    const sights = () => {
        const tree = world.getNearestBlocksWhere(bot, b => /_log$/.test(b.name), 64, 1)[0];
        const animal = world.getNearbyEntities(bot, 48).find(e => ['cow', 'pig', 'sheep', 'chicken', 'rabbit'].includes(e.name));
        return { tree, animal };
    };
    const before = sights();
    await tunnelTo(bot, start.x + head[0] * distance, start.z + head[1] * distance, 8);
    let misses = 0, best = Math.max(0, gone());
    while (gone() < distance && misses < 4 && !bot.interrupt_code) {
        const p = bot.entity.position, side = [0, 24, -24, 40][misses]; // blocked: try around it
        const x = p.x + head[0] * 32 + head[1] * side, z = p.z + head[1] * 32 + head[0] * side;
        try { await goToGoal(bot, new pf.goals.GoalNearXZ(x, z, 6)); } catch { /* a blocked hop counts as a miss below */ }
        if (gone() > best + 8) { best = gone(); misses = 0; }
        else misses++;
        const now = sights();
        if (now.tree && !before.tree) { log(bot, `Found ${now.tree.name} at ${now.tree.position}.`); break; }
        if (now.animal && !before.animal) { log(bot, `Found a ${now.animal.name} at ${now.animal.position.floored()}.`); break; }
    }
    log(bot, `Traveled ${Math.round(gone())} blocks ${direction}, now at ${bot.entity.position.floored()}.${misses >= 4 ? ' The way is blocked: try another direction.' : ''}`);
    return gone() > 8;
}

export async function moveAway(bot, distance) {
    /**
     * Move away from current position in any direction.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {number} distance, the distance to move away.
     * @returns {Promise<boolean>} true if the bot moved away, false otherwise.
     * @example
     * await skills.moveAway(bot, 8);
     **/
    const pos = bot.entity.position;
    let goal = new pf.goals.GoalNear(pos.x, pos.y, pos.z, distance);
    let inverted_goal = new pf.goals.GoalInvert(goal);
    bot.pathfinder.setMovements(new pf.Movements(bot));

    if (bot.modes.isOn('cheat')) {
        const move = new pf.Movements(bot);
        const path = await bot.pathfinder.getPathTo(move, inverted_goal, 10000);
        let last_move = path.path[path.path.length-1];
        if (last_move) {
            let x = Math.floor(last_move.x);
            let y = Math.floor(last_move.y);
            let z = Math.floor(last_move.z);
            bot.chat('/tp @s ' + x + ' ' + y + ' ' + z);
            return true;
        }
    }

    if (onPerch(bot)) { // sprinting off in a new direction from its own bridge is how three bots fell to their death
        const m = new pf.Movements(bot);
        m.allowSprinting = false; m.allowParkour = false; m.maxDropDown = 3;
        bot.pathfinder.setMovements(m);
        await bot.pathfinder.goto(inverted_goal);
    }
    else await goToGoal(bot, inverted_goal);
    let new_pos = bot.entity.position;
    log(bot, `Moved away from ${pos.floored()} to ${new_pos.floored()}.`);
    return true;
}

export async function moveAwayFromEntity(bot, entity, distance=16) {
    /**
     * Move away from the given entity.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {Entity} entity, the entity to move away from.
     * @param {number} distance, the distance to move away.
     * @returns {Promise<boolean>} true if the bot moved away, false otherwise.
     **/
    let goal = new pf.goals.GoalFollow(entity, distance);
    let inverted_goal = new pf.goals.GoalInvert(goal);
    bot.pathfinder.setMovements(new pf.Movements(bot));
    await bot.pathfinder.goto(inverted_goal);
    return true;
}

export async function avoidEnemies(bot, distance=16) {
    /**
     * Move a given distance away from all nearby enemy mobs.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {number} distance, the distance to move away.
     * @returns {Promise<boolean>} true if the bot moved away, false otherwise.
     * @example
     * await skills.avoidEnemies(bot, 8);
     **/
    bot.modes.pause('self_preservation'); // prevents damage-on-low-health from interrupting the bot
    let enemy = world.getNearestEntityWhere(bot, entity => mc.isHostile(entity), distance);
    while (enemy) {
        const follow = new pf.goals.GoalFollow(enemy, distance+1); // move a little further away
        const inverted_goal = new pf.goals.GoalInvert(follow);
        bot.pathfinder.setMovements(new pf.Movements(bot));
        bot.pathfinder.setGoal(inverted_goal, true);
        await new Promise(resolve => setTimeout(resolve, 500));
        enemy = world.getNearestEntityWhere(bot, entity => mc.isHostile(entity), distance);
        if (bot.interrupt_code) {
            break;
        }
        if (enemy && bot.entity.position.distanceTo(enemy.position) < 3) {
            await attackEntity(bot, enemy, false);
        }
    }
    bot.pathfinder.stop();
    log(bot, `Moved ${distance} away from enemies.`);
    return true;
}

export async function stay(bot, seconds=30) {
    /**
     * Stay in the current position until interrupted. Still fights back and swims for air.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {number} seconds, the number of seconds to stay. Defaults to 30. -1 for indefinite.
     * @returns {Promise<boolean>} true if the bot stayed, false otherwise.
     * @example
     * await skills.stay(bot);
     **/
    // never self_defense or self_preservation: the leader stood still in full iron armor while a spider killed it
    bot.modes.pause('unstuck');
    bot.modes.pause('hunting');
    bot.modes.pause('torch_placing');
    bot.modes.pause('item_collecting');
    let start = Date.now();
    while (!bot.interrupt_code && (seconds === -1 || Date.now() - start < seconds*1000)) {
        await new Promise(resolve => setTimeout(resolve, 500));
    }
    log(bot, `Stayed for ${(Date.now() - start)/1000} seconds.`);
    return true;
}

export async function useDoor(bot, door_pos=null) {
    /**
     * Use the door at the given position.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {Vec3} door_pos, the position of the door to use. If null, the nearest door will be used.
     * @returns {Promise<boolean>} true if the door was used, false otherwise.
     * @example
     * let door = world.getNearestBlock(bot, "oak_door", 16).position;
     * await skills.useDoor(bot, door);
     **/
    if (!door_pos) {
        for (let door_type of ['oak_door', 'spruce_door', 'birch_door', 'jungle_door', 'acacia_door', 'dark_oak_door',
                               'mangrove_door', 'cherry_door', 'bamboo_door', 'crimson_door', 'warped_door']) {
            door_pos = world.getNearestBlock(bot, door_type, 16).position;
            if (door_pos) break;
        }
    } else {
        door_pos = Vec3(door_pos.x, door_pos.y, door_pos.z);
    }
    if (!door_pos) {
        log(bot, `Could not find a door to use.`);
        return false;
    }

    bot.pathfinder.setGoal(new pf.goals.GoalNear(door_pos.x, door_pos.y, door_pos.z, 1));
    await new Promise((resolve) => setTimeout(resolve, 1000));
    while (bot.pathfinder.isMoving()) {
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    
    let door_block = bot.blockAt(door_pos);
    await bot.lookAt(door_pos);
    if (!door_block._properties.open)
        await bot.activateBlock(door_block);
    
    bot.setControlState("forward", true);
    await new Promise((resolve) => setTimeout(resolve, 600));
    bot.setControlState("forward", false);
    await bot.activateBlock(door_block);

    log(bot, `Used door at ${door_pos}.`);
    return true;
}

export async function goToBed(bot) {
    /**
     * Sleep in the nearest bed.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @returns {Promise<boolean>} true if the bed was found, false otherwise.
     * @example
     * await skills.goToBed(bot);
     **/
    const beds = bot.findBlocks({
        matching: (block) => {
            return block.name.includes('bed');
        },
        maxDistance: 32,
        count: 1
    });
    if (beds.length === 0) {
        log(bot, `Could not find a bed to sleep in.`);
        return false;
    }
    let loc = beds[0];
    await goToPosition(bot, loc.x, loc.y, loc.z);
    const bed = bot.blockAt(loc);
    await bot.sleep(bed);
    log(bot, `You are in bed.`);
    bot.modes.pause('unstuck');
    while (bot.isSleeping) {
        await new Promise(resolve => setTimeout(resolve, 500));
    }
    log(bot, `You have woken up.`);
    return true;
}

export async function tillAndSow(bot, x, y, z, seedType=null) {
    /**
     * Till the ground at the given position and plant the given seed type.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {number} x, the x coordinate to till.
     * @param {number} y, the y coordinate to till.
     * @param {number} z, the z coordinate to till.
     * @param {string} plantType, the type of plant to plant. Defaults to none, which will only till the ground.
     * @returns {Promise<boolean>} true if the ground was tilled, false otherwise.
     * @example
     * let position = world.getPosition(bot);
     * await skills.tillAndSow(bot, position.x, position.y - 1, position.x, "wheat");
     **/
    let pos = new Vec3(Math.floor(x), Math.floor(y), Math.floor(z));
    let block = bot.blockAt(pos);
    log(bot, `Planting ${seedType} at x:${x.toFixed(1)}, y:${y.toFixed(1)}, z:${z.toFixed(1)}.`);

    if (bot.modes.isOn('cheat')) {
        let to_remove = ['_seed', '_seeds'];
        for (let remove of to_remove) {
            if (seedType.endsWith(remove)) {
                seedType = seedType.replace(remove, '');
            }
        }
        placeBlock(bot, 'farmland', x, y, z);
        placeBlock(bot, seedType, x, y+1, z);
        return true;
    }

    if (block.name !== 'grass_block' && block.name !== 'dirt' && block.name !== 'farmland') {
        log(bot, `Cannot till ${block.name}, must be grass_block or dirt.`);
        return false;
    }
    let above = bot.blockAt(new Vec3(x, y+1, z));
    if (above.name !== 'air') {
        if (block.name === 'farmland') {
            log(bot, `Land is already farmed with ${above.name}.`);
            return true;
        }
        let broken = await breakBlockAt(bot, x, y+1, z);
        if (!broken) {
            log(bot, `Cannot cannot break above block to till.`);
            return false;
        }
    }
    // if distance is too far, move to the block
    if (bot.entity.position.distanceTo(block.position) > 4.5) {
        let pos = block.position;
        bot.pathfinder.setMovements(new pf.Movements(bot));
        await goToGoal(bot, new pf.goals.GoalNear(pos.x, pos.y, pos.z, 4));
    }
    if (block.name !== 'farmland') {
        let hoe = bot.inventory.items().find(item => item.name.includes('hoe'));
        let to_equip = hoe?.name || 'diamond_hoe';
        if (!await equip(bot, to_equip)) {
            log(bot, `Cannot till, no hoes.`);
            return false;
        }
        await bot.activateBlock(block);
        log(bot, `Tilled block x:${x.toFixed(1)}, y:${y.toFixed(1)}, z:${z.toFixed(1)}.`);
    }
    
    if (seedType) {
        if (seedType.endsWith('seed') && !seedType.endsWith('seeds'))
            seedType += 's'; // fixes common mistake
        let equipped_seeds = await equip(bot, seedType);
        if (!equipped_seeds) {
            log(bot, `No ${seedType} to plant.`);
            return false;
        }

        await bot.activateBlock(block);
        log(bot, `Planted ${seedType} at x:${x.toFixed(1)}, y:${y.toFixed(1)}, z:${z.toFixed(1)}.`);
    }
    return true;
}

export async function activateNearestBlock(bot, type) {
    /**
     * Activate the nearest block of the given type.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {string} type, the type of block to activate.
     * @returns {Promise<boolean>} true if the block was activated, false otherwise.
     * @example
     * await skills.activateNearestBlock(bot, "lever");
     * **/
    let block = world.getNearestBlock(bot, type, 16);
    if (!block) {
        log(bot, `Could not find any ${type} to activate.`);
        return false;
    }
    if (bot.entity.position.distanceTo(block.position) > 4.5) {
        let pos = block.position;
        bot.pathfinder.setMovements(new pf.Movements(bot));
        await goToGoal(bot, new pf.goals.GoalNear(pos.x, pos.y, pos.z, 4));
    }
    await bot.activateBlock(block);
    log(bot, `Activated ${type} at x:${block.position.x.toFixed(1)}, y:${block.position.y.toFixed(1)}, z:${block.position.z.toFixed(1)}.`);
    return true;
}

/**
 * Helper function to find and navigate to a villager for trading
 * @param {MinecraftBot} bot - reference to the minecraft bot
 * @param {number} id - the entity id of the villager
 * @returns {Promise<Object|null>} the villager entity if found and reachable, null otherwise
 */
async function findAndGoToVillager(bot, id) {
    id = id+"";
    const entity = bot.entities[id];
    
    if (!entity) {
        log(bot, `Cannot find villager with id ${id}`);
        let entities = world.getNearbyEntities(bot, 16);
        let villager_list = "Available villagers:\n";
        for (let entity of entities) {
            if (entity.name === 'villager') {
                if (entity.metadata && entity.metadata[16] === 1) {
                    villager_list += `${entity.id}: baby villager\n`;
                } else {
                    const profession = world.getVillagerProfession(entity);
                    villager_list += `${entity.id}: ${profession}\n`;
                }
            }
        }
        if (villager_list === "Available villagers:\n") {
            log(bot, "No villagers found nearby.");
            return null;
        }
        log(bot, villager_list);
        return null;
    }
    
    if (entity.entityType !== bot.registry.entitiesByName.villager.id) {
        log(bot, 'Entity is not a villager');
        return null;
    }
    
    if (entity.metadata && entity.metadata[16] === 1) {
        log(bot, 'This is either a baby villager or a villager with no job - neither can trade');
        return null;
    }
    
    const distance = bot.entity.position.distanceTo(entity.position);
    if (distance > 4) {
        log(bot, `Villager is ${distance.toFixed(1)} blocks away, moving closer...`);
        try {
            bot.modes.pause('unstuck');
            const goal = new pf.goals.GoalFollow(entity, 2);
            await goToGoal(bot, goal);
            
            
            log(bot, 'Successfully reached villager');
        } catch (err) {
            log(bot, 'Failed to reach villager - pathfinding error or villager moved');
            console.log(err);
            return null;
        } finally {
            bot.modes.unpause('unstuck');
        }
    }
    
    return entity;
}

/**
 * Show available trades for a specified villager
 * @param {MinecraftBot} bot - reference to the minecraft bot
 * @param {number} id - the entity id of the villager to show trades for
 * @returns {Promise<boolean>} true if trades were shown successfully, false otherwise
 * @example
 * await skills.showVillagerTrades(bot, "123");
 */
export async function showVillagerTrades(bot, id) {
    const villagerEntity = await findAndGoToVillager(bot, id);
    if (!villagerEntity) {
        return false;
    }
    
    try {
        const villager = await bot.openVillager(villagerEntity);
        
        if (!villager.trades || villager.trades.length === 0) {
            log(bot, 'This villager has no trades available - might be sleeping, a baby, or jobless');
            villager.close();
            return false;
        }
        
        log(bot, `Villager has ${villager.trades.length} available trades:`);
        stringifyTrades(bot, villager.trades).forEach((trade, i) => {
            const tradeInfo = `${i + 1}: ${trade}`;
            console.log(tradeInfo);
            log(bot, tradeInfo);
        });
        
        villager.close();
        return true;
    } catch (err) {
        log(bot, 'Failed to open villager trading interface - they might be sleeping, a baby, or jobless');
        console.log('Villager trading error:', err.message);
        return false;
    }
}

/**
 * Trade with a specified villager
 * @param {MinecraftBot} bot - reference to the minecraft bot
 * @param {number} id - the entity id of the villager to trade with
 * @param {number} index - the index (1-based) of the trade to execute
 * @param {number} count - how many times to execute the trade (optional)
 * @returns {Promise<boolean>} true if trade was successful, false otherwise
 * @example
 * await skills.tradeWithVillager(bot, "123", "1", "2");
 */
export async function tradeWithVillager(bot, id, index, count) {
    const villagerEntity = await findAndGoToVillager(bot, id);
    if (!villagerEntity) {
        return false;
    }
    
    try {
        const villager = await bot.openVillager(villagerEntity);
        
        if (!villager.trades || villager.trades.length === 0) {
            log(bot, 'This villager has no trades available - might be sleeping, a baby, or jobless');
            villager.close();
            return false;
        }
        
        const tradeIndex = parseInt(index) - 1; // Convert to 0-based index
        const trade = villager.trades[tradeIndex];
        
        if (!trade) {
            log(bot, `Trade ${index} not found. This villager has ${villager.trades.length} trades available.`);
            villager.close();
            return false;
        }
        
        if (trade.disabled) {
            log(bot, `Trade ${index} is currently disabled`);
            villager.close();
            return false;
        }

        const item_2 = trade.inputItem2 ? stringifyItem(bot, trade.inputItem2)+' ' : '';
        log(bot, `Trading ${stringifyItem(bot, trade.inputItem1)} ${item_2}for ${stringifyItem(bot, trade.outputItem)}...`);
        
        const maxPossibleTrades = trade.maximumNbTradeUses - trade.nbTradeUses;
        const requestedCount = count;
        const actualCount = Math.min(requestedCount, maxPossibleTrades);
        
        if (actualCount <= 0) {
            log(bot, `Trade ${index} has been used to its maximum limit`);
            villager.close();
            return false;
        }
        
        if (!hasResources(villager.slots, trade, actualCount)) {
            log(bot, `Don't have enough resources to execute trade ${index} ${actualCount} time(s)`);
            villager.close();
            return false;
        }
        
        log(bot, `Executing trade ${index} ${actualCount} time(s)...`);
        
        try {
            await bot.trade(villager, tradeIndex, actualCount);
            log(bot, `Successfully traded ${actualCount} time(s)`);
            villager.close();
            return true;
        } catch (tradeErr) {
            log(bot, 'An error occurred while trying to execute the trade');
            console.log('Trade execution error:', tradeErr.message);
            villager.close();
            return false;
        }
    } catch (err) {
        log(bot, 'Failed to open villager trading interface');
        console.log('Villager interface error:', err.message);
        return false;
    }
}

function hasResources(window, trade, count) {
    const first = enough(trade.inputItem1, count);
    const second = !trade.inputItem2 || enough(trade.inputItem2, count);
    return first && second;

    function enough(item, count) {
        let c = 0;
        window.forEach((element) => {
            if (element && element.type === item.type && element.metadata === item.metadata) {
                c += element.count;
            }
        });
        return c >= item.count * count;
    }
}

function stringifyTrades(bot, trades) {
    return trades.map((trade) => {
        let text = stringifyItem(bot, trade.inputItem1);
        if (trade.inputItem2) text += ` & ${stringifyItem(bot, trade.inputItem2)}`;
        if (trade.disabled) text += ' x '; else text += ' » ';
        text += stringifyItem(bot, trade.outputItem);
        return `(${trade.nbTradeUses}/${trade.maximumNbTradeUses}) ${text}`;
    });
}

function stringifyItem(bot, item) {
    if (!item) return 'nothing';
    let text = `${item.count} ${item.displayName}`;
    if (item.nbt && item.nbt.value) {
        const ench = item.nbt.value.ench;
        const StoredEnchantments = item.nbt.value.StoredEnchantments;
        const Potion = item.nbt.value.Potion;
        const display = item.nbt.value.display;

        if (Potion) text += ` of ${Potion.value.replace(/_/g, ' ').split(':')[1] || 'unknown type'}`;
        if (display) text += ` named ${display.value.Name.value}`;
        if (ench || StoredEnchantments) {
            text += ` enchanted with ${(ench || StoredEnchantments).value.value.map((e) => {
                const lvl = e.lvl.value;
                const id = e.id.value;
                return bot.registry.enchantments[id].displayName + ' ' + lvl;
            }).join(' ')}`;
        }
    }
    return text;
}

export async function digDown(bot, distance = 10) {
    /**
     * Digs down a specified distance. Will stop if it reaches lava, water, or a fall of >=4 blocks below the bot.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {int} distance, distance to dig down.
     * @returns {Promise<boolean>} true if successfully dug all the way down.
     * @example
     * await skills.digDown(bot, 10);
     **/

    let start_block_pos = bot.blockAt(bot.entity.position).position;
    for (let i = 1; i <= distance; i++) {
        const targetBlock = bot.blockAt(start_block_pos.offset(0, -i, 0));
        let belowBlock = bot.blockAt(start_block_pos.offset(0, -i-1, 0));

        if (!targetBlock || !belowBlock) {
            log(bot, `Dug down ${i-1} blocks, but reached the end of the world.`);
            return true;
        }

        // Check for lava, water
        if (targetBlock.name === 'lava' || targetBlock.name === 'water' || 
            belowBlock.name === 'lava' || belowBlock.name === 'water') {
            log(bot, `Dug down ${i-1} blocks, but reached ${belowBlock ? belowBlock.name : '(lava/water)'}`)
            return false;
        }

        const MAX_FALL_BLOCKS = 2;
        let num_fall_blocks = 0;
        for (let j = 0; j <= MAX_FALL_BLOCKS; j++) {
            if (!belowBlock || (belowBlock.name !== 'air' && belowBlock.name !== 'cave_air')) {
                break;
            }
            num_fall_blocks++;
            belowBlock = bot.blockAt(belowBlock.position.offset(0, -1, 0));
        }
        if (num_fall_blocks > MAX_FALL_BLOCKS) {
            log(bot, `Dug down ${i-1} blocks, but reached a drop below the next block.`);
            return false;
        }

        if (targetBlock.name === 'air' || targetBlock.name === 'cave_air') {
            log(bot, 'Skipping air block');
            console.log(targetBlock.position);
            continue;
        }

        let dug = await breakBlockAt(bot, targetBlock.position.x, targetBlock.position.y, targetBlock.position.z);
        if (!dug) {
            log(bot, 'Failed to dig block at position:' + targetBlock.position);
            return false;
        }
    }
    log(bot, `Dug down ${distance} blocks.`);
    return true;
}

// Work instead of waiting in a hole: down to where the ore is, then a tunnel two high, walled off behind us. 20 bots spent 1,300 minutes of
// one day's nights on !stay. Only ore that shows in the walls is taken, the way a player mines: nothing looks through rock here.
const ORE = /^(deepslate_)?(coal|iron|copper|gold|diamond|redstone|lapis|emerald)_ore$/;
export async function branchMine(bot, minutes = 3) {
    /**
     * Dig down to a useful depth and tunnel there, taking stone and every ore that shows. Safe at night: the way in is closed behind you.
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @param {number} minutes, how long, at most 3 at a time.
     * @returns {Promise<boolean>} true if it mined anything.
     * @example
     * await skills.branchMine(bot, 3);
     **/
    if (!/overworld/.test(bot.game.dimension)) { log(bot, 'Only in the overworld: in the nether digging ends in lava.'); return false; }
    const picks = () => bot.inventory.items().filter(i => i.name.endsWith('_pickaxe'));
    if (!picks().length) { log(bot, 'You need a pickaxe to mine.'); return false; }
    const begun = Date.now(), limit = Math.min(Math.max(minutes, 0.5), 3) * 60000, before = world.getInventoryCounts(bot), dark = isNight(bot);
    const at = p => bot.blockAt(p), solid = p => at(p)?.boundingBox === 'block', bad = p => /water|lava/.test(at(p)?.name ?? 'lava');
    const sides = [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([x, z]) => new Vec3(x, 0, z)), around = [...sides, new Vec3(0, 1, 0), new Vec3(0, -1, 0)];
    const feet = () => bot.entity.position.offset(0, 0.3, 0).floored(), held = new Set(); // held: cells we opened ourselves
    const worn = () => picks().reduce((n, i) => n + i.maxDurability - i.durabilityUsed, 0) < 12; // the last one has to get us out again
    const late = () => bot.interrupt_code || bot.health <= 0 || Date.now() - begun > limit || (dark && !isNight(bot)) || worn();
    const safe = p => !around.some(s => bad(p.plus(s))) && !PROTECTED.test(at(p)?.name ?? '') && at(p)?.name !== 'bedrock' && at(p)?.name !== 'spawner';
    const open = async p => { // sand and gravel fall back in
        for (let t = 0; t < 7 && solid(p) && !bot.interrupt_code; t++) {
            if (!safe(p)) return false;
            await bot.tool.equipForBlock(at(p));
            try { await bot.dig(at(p), true); } catch { await new Promise(r => setTimeout(r, 150)); }
            if (/sand|gravel/.test(at(p.offset(0, 1, 0))?.name ?? '')) await new Promise(r => setTimeout(r, 600));
        }
        held.add(`${p}`);
        return !solid(p);
    };
    const close = async p => {
        const item = bot.inventory.items().find(i => /^(cobblestone|cobbled_deepslate|dirt|andesite|diorite|granite|tuff|netherrack)$/.test(i.name)), side = around.find(s => solid(p.plus(s)));
        if (solid(p) || !item || !side) return solid(p);
        try { await bot.equip(item, 'hand'); await Promise.race([bot.placeBlock(at(p.plus(side)), side.scaled(-1)), new Promise(r => setTimeout(r, 1000))]); } catch { /* looked at below */ }
        return solid(p);
    };
    const walk = async to => {
        const mid = to.offset(0.5, 0, 0.5);
        for (let t = 0; t < 50 && !bot.interrupt_code; t++) {
            const p = bot.entity.position;
            if (Math.hypot(p.x - mid.x, p.z - mid.z) < 0.25 && Math.abs(p.y - mid.y) < 0.6) break;
            await bot.lookAt(mid.offset(0, 1, 0), true);
            bot.setControlState('forward', true); bot.setControlState('jump', p.y < mid.y - 0.1 && bot.entity.onGround);
            await new Promise(r => setTimeout(r, 50));
        }
        bot.clearControlStates();
        return feet().equals(to);
    };
    // ore that the tunnel laid bare, and the rest of the vein as it comes to light
    const vein = async c => {
        const todo = [c.offset(1, 0, 0), c.offset(-1, 0, 0), c.offset(0, 0, 1), c.offset(0, 0, -1)].flatMap(p => [p, p.offset(0, 1, 0)]).concat([c.offset(0, 2, 0), c.offset(0, -1, 0)]);
        let dug = 0;
        for (let k = 0; k < todo.length && k < 60 && !late(); k++) {
            const p = todo[k], b = at(p);
            if (!ORE.test(b?.name ?? '') || !safe(p) || p.offset(0.5, 0.5, 0.5).distanceTo(bot.entity.position.offset(0, 1.62, 0)) > 4.3) continue;
            if (p.y < c.y && !solid(p.offset(0, -1, 0))) continue;
            await bot.tool.equipForBlock(b);
            if (!b.canHarvest(bot.heldItem?.type ?? null)) continue; // iron with a wooden pickaxe is only lost
            if (await open(p)) { dug++; todo.push(...around.map(s => p.plus(s))); }
        }
        if (!dug) return;
        await new Promise(r => setTimeout(r, 500));
        for (const e of Object.values(bot.entities).filter(e => e.name === 'item' && e.position.distanceTo(bot.entity.position) < 5 && /coal|raw_|diamond|redstone|lapis|emerald/.test(e.getDroppedItem?.()?.name ?? ''))) if (!bot.interrupt_code) await walkToItem(bot, e, true);
        bot.pathfinder.setGoal(null);
        if (!feet().equals(c)) await walk(c);
    };
    let steps = 0, why = '', turn = Math.floor(Math.random() * 4), blocked = 0;
    const tunnel = async n => { // n blocks on, round whatever is in the way
        for (let done = 0; done < n && !late();) {
            const c = feet(), to = c.plus(sides[turn]), cells = [to.offset(0, 1, 0), to];
            // open rock ahead is a cave: wall it off, go another way
            const cave = cells.some(p => !solid(p) && !held.has(`${p}`));
            if (cave) for (const p of cells) if (!solid(p)) await close(p);
            if (cave || !cells.every(safe) || (!solid(to.offset(0, -1, 0)) && !await close(to.offset(0, -1, 0))) || !await open(cells[0]) || !await open(cells[1]) || !await walk(to)) {
                turn = (turn + (blocked % 2 ? 2 : 1)) % 4;
                if (++blocked > 6) return false;
                continue;
            }
            blocked = 0; done++; steps++;
            await vein(to);
            if (steps % 8 === 4) { const back = feet().minus(sides[turn].scaled(2)); if (held.has(`${back}`)) { await close(back); await close(back.offset(0, 1, 0)); } }
        }
        return true;
    };
    bot.modes.pause('unstuck');
    try {
        // iron is thickest at 16, coal higher up; 40 has both. A pickaxe with little left is for the tunnel, not for the way down
        const top = feet().y, uses = picks().reduce((n, i) => n + i.maxDurability - i.durabilityUsed, 0), deep = Math.max((before.coal || 0) >= 10 ? 16 : 40, top - Math.floor(uses / 3));
        for (let t = 0; t < 6 && feet().y > deep + 2 && !late(); t++) {
            const from = feet(), said = bot.output;
            await digDown(bot, Math.min(from.y - deep, 24)).catch(() => {});
            bot.output = said; // a line for every block: the model only needs the sum at the end
            await new Promise(r => setTimeout(r, 300));
            for (let y = from.y; y >= feet().y; y--) held.add(`${new Vec3(from.x, y, from.z)}`);
            if (from.y - feet().y > 2 && !solid(from.offset(0, 1, 0))) await close(feet().offset(0, 2, 0));
            if (feet().y > deep + 2 && from.y - feet().y < 20 && !await tunnel(5)) break;
        }
        if (feet().y > top - 4 && feet().y > 55 && !late()) why = 'Water, lava or a cave is in the way of digging down here: go 20 blocks away and try again.';
        else while (!late()) if (!await tunnel(40)) { why = 'Water, lava or caves on all sides: move 10 blocks and try again.'; break; }
    } finally { bot.clearControlStates(); bot.modes.unpause('unstuck'); }
    const now = world.getInventoryCounts(bot), got = Object.keys(now).filter(k => /coal|raw_|diamond|redstone|lapis|emerald|cobble|^dirt$|andesite|granite|diorite|tuff/.test(k) && now[k] > (before[k] || 0)).map(k => `${now[k] - (before[k] || 0)} ${k}`);
    why ||= worn() ? 'Your pickaxe is nearly through: craft a stone_pickaxe now (3 cobblestone, 2 sticks), then go on.' : dark && !isNight(bot) ? 'It is morning: !goToSurface.' : isNight(bot) ? 'Still night: smelt and craft what you can, then !branchMine(3) again.' : 'Use it again to go on.';
    log(bot, `Mined for ${((Date.now() - begun) / 60000).toFixed(1)} min at y ${feet().y}: ${got.join(', ') || 'nothing'}. ${why}`);
    return got.length > 0;
}

// Dig a staircase up to open sky, by hand if it has to. For holes the path finder sees no way out of: no pickaxe, no blocks to tower with.
// the light alone is not enough: it stays as it was when the blocks around it change
function openSky(bot, p) {
    if (!(bot.blockAt(p)?.skyLight >= 15)) return false;
    for (let y = 1; y < 80; y++) if (bot.blockAt(p.offset(0, y, 0))?.boundingBox === 'block') return false;
    return true;
}
export async function stairUp(bot, top, maxMs = 8 * 60000) {
    const solid = p => bot.blockAt(p)?.boundingBox === 'block', name = p => bot.blockAt(p)?.name ?? '';
    const sides = [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([x, z]) => new Vec3(x, 0, z));
    const start = Date.now(), from = Math.floor(bot.entity.position.y);
    if (bot.entity.isInWater && !await swimToLedge(bot) && !await digLedge(bot)) { log(bot, 'No dry spot here to start digging up from.'); return false; }
    let last = 0, died = false;
    const been = new Set();
    const onDeath = () => { died = true; };
    bot.once('death', onDeath);
    while (Date.now() - start < maxMs && !bot.interrupt_code && !died) {
        if (bot.entity.isInWater && !await swimToLedge(bot)) break;
        const p = bot.entity.position.offset(0, 0.3, 0).floored();
        if (p.y >= top || openSky(bot, p)) break;
        been.add(`${p}`);
        let best = null;
        // a step up, else along the level to get past water or lava
        for (const up of [1, 0]) for (let k = 0; k < 4 && !(best && best.up > up); k++) {
            const d = sides[(last + k) % 4], step = p.plus(d).offset(0, up - 1, 0); // the block to stand on
            const cells = [step.offset(0, 2, 0), step.offset(0, 1, 0), ...(up ? [p.offset(0, 2, 0)] : [])];
            const dig = cells.filter(solid);
            const bad = been.has(`${step.offset(0, 1, 0)}`) || !solid(step) || cells.some(c => /water|lava/.test(name(c)) || name(c) === 'bedrock' || PROTECTED.test(name(c)) ||
                [...sides, new Vec3(0, 1, 0)].some(s => /water|lava/.test(name(c.plus(s)))));
            if (!bad && (!best || dig.length < best.dig.length)) best = { up, dig, step, k: (last + k) % 4 };
        }
        if (!best) { bot.removeListener('death', onDeath); log(bot, `Dug up from y=${from} to y=${p.y}, but water, lava or a drop is in the way here. Move a few blocks and try again.`); return false; }
        last = best.k;
        for (const c of best.dig) for (let t = 0; t < 4 && solid(c) && !bot.interrupt_code; t++) { // sand and gravel fall back in
            await bot.tool.equipForBlock(bot.blockAt(c));
            try { await bot.dig(bot.blockAt(c), true); } catch { await new Promise(r => setTimeout(r, 200)); }
            await new Promise(r => setTimeout(r, /sand|gravel/.test(name(c.offset(0, 1, 0))) ? 700 : 0));
            // sand came down on our own head and smothered a bot one step from daylight
            for (let n = 0; n < 12 && solid(p.offset(0, 1, 0)) && !bot.interrupt_code && !died; n++) {
                await bot.tool.equipForBlock(bot.blockAt(p.offset(0, 1, 0)));
                try { await bot.dig(bot.blockAt(p.offset(0, 1, 0)), true); } catch { /* again */ }
                await new Promise(r => setTimeout(r, 400));
            }
        }
        const to = best.step.offset(0.5, 1, 0.5);
        for (let t = 0; t < 60 && !bot.interrupt_code && !died; t++) {
            const at = bot.entity.position;
            if (bot.entity.onGround && Math.abs(at.y - to.y) < 0.6 && Math.hypot(at.x - to.x, at.z - to.z) < 0.3) break;
            await bot.lookAt(to.offset(0, 1.6, 0), true);
            bot.setControlState('forward', true); bot.setControlState('jump', at.y < to.y - 0.1);
            await new Promise(r => setTimeout(r, 50));
        }
        bot.clearControlStates();
        await new Promise(r => setTimeout(r, 150));
    }
    bot.removeListener('death', onDeath);
    if (died) return false;
    const y = Math.floor(bot.entity.position.y);
    log(bot, `Dug a staircase up from y=${from} to y=${y}.`);
    return y > from;
}

export async function goToSurface(bot) {
    /**
     * Navigate to the surface (highest non-air block at current x,z).
     * @param {MinecraftBot} bot, reference to the minecraft bot.
     * @returns {Promise<boolean>} true if the surface was reached, false otherwise.
     **/
    const pos = bot.entity.position;
    for (let y = 360; y > -64; y--) { // probably not the best way to find the surface but it works
        const block = bot.blockAt(new Vec3(pos.x, y, pos.z));
        if (!block || block.name === 'air' || block.name === 'cave_air') {
            continue;
        }
        if (pos.y > y) return true;
        // in the water with no pickaxe: every dig from in there ends in drowning, so get dry and dig up from that
        if (bot.entity.isInWater && (await swimToLedge(bot) || await digLedge(bot)) && !bot.inventory.items().some(i => i.name.endsWith('_pickaxe'))) return await stairUp(bot, y + 1, 200000);
        // the watchdog restarts a bot that has not thought for 5 minutes: both halves together have to end before that
        const cap = setTimeout(() => bot.pathfinder.setGoal(null), 80000);
        try { if (await goToPosition(bot, block.position.x, block.position.y + 1, block.position.z, 1)) return true; }
        finally { clearTimeout(cap); }
        if (bot.interrupt_code) return false;
        await stairUp(bot, y + 1, 130000);
        const now = bot.entity.position.offset(0, 0.3, 0).floored();
        if (now.y >= y || openSky(bot, now)) return true;
        log(bot, `Not at the surface yet: y=${now.y} of ${y + 1}. Use !goToSurface again to go on from here.`);
        return false;
    }
    return false;
}

export async function useToolOn(bot, toolName, targetName) {
    /**
     * Equip a tool and use it on the nearest target.
     * @param {MinecraftBot} bot
     * @param {string} toolName - item name of the tool to equip, or "hand" for no tool.
     * @param {string} targetName - entity type, block type, or "nothing" for no target
     * @returns {Promise<boolean>} true if action succeeded
     */
    if (!bot.inventory.slots.find(slot => slot && slot.name === toolName) && !bot.game.gameMode === 'creative') {
        log(bot, `You do not have any ${toolName} to use.`);
        return false;
    }

    targetName = targetName.toLowerCase();
    if (targetName === 'nothing') {
        const equipped = await equip(bot, toolName);
        if (!equipped) {
            return false;
        }
        await bot.activateItem();
        log(bot, `Used ${toolName}.`);
    } else if (world.isEntityType(targetName)) {
        const entity = world.getNearestEntityWhere(bot, e => e.name === targetName, 64);
        if (!entity) {
            log(bot, `Could not find any ${targetName}.`);
            return false;
        }
        await goToPosition(bot, entity.position.x, entity.position.y, entity.position.z);
        if (toolName === 'hand') {
            await bot.unequip('hand');
        }
        else {
            const equipped = await equip(bot, toolName);
            if (!equipped) return false;
        }
        await bot.useOn(entity);
        log(bot, `Used ${toolName} on ${targetName}.`);
    } else {
        let block = null;
        if (targetName === 'water' || targetName === 'lava') {
            // we want to get liquid source blocks, not flowing blocks
            // so search for blocks with metadata 0 (not flowing)
            let blocks = world.getNearestBlocksWhere(bot, block => block.name === targetName && block.metadata === 0, 64, 1);
            if (blocks.length === 0) {
                log(bot, `Could not find any source ${targetName}.`);
                return false;
            }
            block = blocks[0];
        }
        else {
            block = world.getNearestBlock(bot, targetName, 64);
        }
        if (!block) {
            log(bot, `Could not find any ${targetName}.`);
            return false;
        }
        return await useToolOnBlock(bot, toolName, block);
    }

    return true;
 }

 export async function useToolOnBlock(bot, toolName, block) {
    /**
     * Use a tool on a specific block.
     * @param {MinecraftBot} bot
     * @param {string} toolName - item name of the tool to equip, or "hand" for no tool.
     * @param {Block} block - the block reference to use the tool on.
     * @returns {Promise<boolean>} true if action succeeded
     */

    const distance = toolName === 'water_bucket' && block.name !== 'lava' ? 1.5 : 2;
    await goToPosition(bot, block.position.x, block.position.y, block.position.z, distance);
    await bot.lookAt(block.position.offset(0.5, 0.5, 0.5));

    // if block in view is closer than the target block, it is in our way. try to move closer
    const viewBlocked = () => {
        const blockInView = bot.blockAtCursor(5);
        const headPos = bot.entity.position.offset(0, bot.entity.height, 0);
        return blockInView && 
            !blockInView.position.equals(block.position) && 
            blockInView.position.distanceTo(headPos) < block.position.distanceTo(headPos);
    }
    const blockInView = bot.blockAtCursor(5);
    if (viewBlocked()) {
        log(bot, `Block ${blockInView.name} is in the way, moving closer...`);
        // choose random block next to target block, go to it
        const nearbyPos = block.position.offset(Math.random() * 2 - 1, 0, Math.random() * 2 - 1);
        await goToPosition(bot, nearbyPos.x, nearbyPos.y, nearbyPos.z, 1);
        await bot.lookAt(block.position.offset(0.5, 0.5, 0.5));
        if (viewBlocked()) {
            const blockInView = bot.blockAtCursor(5);
            log(bot, `Block ${blockInView.name} is in the way, not using ${toolName}.`);
            return false;
        }
    }

    const equipped = await equip(bot, toolName);

    if (!equipped) {
        log(bot, `Could not equip ${toolName}.`);
        return false;
    }
    if (toolName.includes('bucket')) {
        await bot.activateItem();
    }
    else {
        await bot.activateBlock(block);
    }
    log(bot, `Used ${toolName} on ${block.name}.`);
    return true;
 }
