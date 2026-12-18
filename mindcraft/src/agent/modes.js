import * as skills from './library/skills.js';
import * as world from './library/world.js';
import * as mc from '../utils/mcdata.js';
import settings from './settings.js'
import convoManager from './conversation.js';
import * as survival from './survival.js';
import { heartOf, leaveTrouble, shelter, shouldHeadHome } from './building/base.js';
import { jobOf } from './job.js';
import { recall, remember, dimension, gearAround } from './coach.js';
import Vec3 from 'vec3';

async function say(agent, message) {
    agent.bot.modes.behavior_log += message + '\n';
    if (agent.shut_up || !settings.narrate_behavior) return;
    agent.openChat(message);
}

// a mode is a function that is called every tick to respond immediately to the world
// it has the following fields:
// on: whether 'update' is called every tick
// active: whether an action has been triggered by the mode and hasn't yet finished
// paused: whether the mode is paused by another action that overrides the behavior (eg followplayer implements its own self defense)
// update: the function that is called every tick (if on is true)
// when a mode is active, it will trigger an action to be performed but won't wait for it to return output

// the order of this list matters! first modes will be prioritized
// while update functions are async, they should *not* be awaited longer than ~100ms as it will block the update loop
// to perform longer actions, use the execute function which won't block the update loop
// obsidian takes 9 s a block and starts over when interrupted, so errands wait for it
const slowDig = bot => /obsidian|ancient_debris/.test(bot.targetDigBlock?.name || '');
const building = agent => jobOf(agent).spares;

const modes_list = [
    {
        name: 'self_preservation',
        description: 'Respond to drowning, burning, and damage at low health. Interrupts all actions.',
        interrupts: ['all'],
        on: true,
        active: false,
        update: async function (agent) {
            const bot = agent.bot;
            let block = bot.blockAt(bot.entity.position);
            let blockAbove = bot.blockAt(bot.entity.position.offset(0, 1, 0));
            if (!block) block = {name: 'air'}; // hacky fix when blocks are not loaded
            if (!blockAbove) blockAbove = {name: 'air'};
            // Bobbing in water under a low ceiling puts the eyes inside the rock for an instant. That was taken for being buried, every few
            // seconds, and cut off every command solo_19 gave for ten hours: so it has to last
            this.buried = survival.headStuck(bot) ? this.buried || Date.now() : 0;
            // a real path through the water to air: jump alone drowned bots under cave ceilings
            if (survival.needsAir(bot)) {
                say(agent, 'Running out of air, swimming to air!');
                execute(this, agent, async () => { await survival.swimToAir(bot); });
            }
            else if (blockAbove.name === 'water') {
                // does not call execute so does not interrupt other actions
                if (!bot.pathfinder.goal) {
                    bot.setControlState('jump', true);
                }
            }
            else if (this.buried && Date.now() - this.buried >= 250) {
                const b = survival.headStuck(bot), p = bot.entity.position;
                console.log(`head in ${b?.name} at ${b?.position}, feet ${p.x.toFixed(2)} ${p.y.toFixed(3)} ${p.z.toFixed(2)}, for ${Date.now() - this.buried} ms, air ${bot.oxygenLevel}`);
                say(agent, 'A block is on my head, digging out!');
                execute(this, agent, async () => {
                    if (await survival.freeHead(bot)) skills.log(bot, 'Sand, gravel or rock covered your head: dug free.');
                });
            }
            else if (block.name === 'lava' || block.name === 'fire' ||
                blockAbove.name === 'lava' || blockAbove.name === 'fire' || (survival.isBurning(bot) && survival.canDouse(bot))) {
                say(agent, 'I\'m on fire!');
                execute(this, agent, async () => {
                    // out first, then put the flames out: they go on for 15 seconds after the lava and take as many hearts
                    await survival.leaveLava(bot);
                    if (bot.interrupt_code) return;
                    const clear = await survival.leaveHot(bot); // a bucket poured at the edge goes into the lava
                    if (bot.interrupt_code) return;
                    if (survival.isBurning(bot)) await survival.douse(bot);
                    else if (!clear) await skills.moveAway(bot, 5);
                });
            }
            else if (!(Date.now() - (bot.walling || 0) < 8000) && Date.now() - bot.lastDamageTime < 3000 && (bot.health < 5 || bot.lastDamageTaken >= bot.health)) {
                say(agent, 'I\'m dying!');
                execute(this, agent, async () => {
                    // walking 20 blocks away dug through walls with the mob still hitting: run, then hole up and heal
                    const creeper = world.getNearestEntityWhere(bot, e => e.name === 'creeper', 5);
                    if (!creeper && survival.canWin(bot) && await survival.fight(bot) === 'won') return;
                    if (!creeper && await survival.holeUp(bot)) return;
                    await survival.flee(bot, 16);
                    if (bot.health < 10 && survival.isExposed(bot)) await survival.digIn(bot);
                });
            }
            else if (agent.isIdle()) {
                bot.clearControlStates(); // clear jump if not in danger or doing anything else
            }
        }
    },
    {
        name: 'unstuck',
        description: 'Attempt to get unstuck when in the same place for a while. Interrupts some actions.',
        interrupts: ['all'],
        on: true,
        active: false,
        prev_location: null,
        distance: 2,
        stuck_time: 0,
        last_time: Date.now(),
        max_stuck_time: 20,
        prev_dig_block: null,
        update: async function (agent) {
            // sitting still in a sealed night shelter or a bed is not being stuck
            if (agent.isIdle() || agent.bot.isSleeping || agent.actions.currentActionLabel === 'mode:night_shelter') {
                this.prev_location = null;
                this.stuck_time = 0;
                return; // don't get stuck when idle
            }
            const bot = agent.bot;
            const cur_dig_block = bot.targetDigBlock;
            if (cur_dig_block && !this.prev_dig_block) {
                this.prev_dig_block = cur_dig_block;
            }
            if (this.prev_location && this.prev_location.distanceTo(bot.entity.position) < this.distance && cur_dig_block == this.prev_dig_block) {
                this.stuck_time += (Date.now() - this.last_time) / 1000;
            }
            else {
                this.prev_location = bot.entity.position.clone();
                this.stuck_time = 0;
                this.prev_dig_block = null;
            }
            // wading against a current is slow, not stuck: solo_3 was sent back to the start of a flooded tunnel every 20 s
            const max_stuck_time = cur_dig_block?.name === 'obsidian' || bot.entity.isInWater ? this.max_stuck_time * 2 : this.max_stuck_time;
            if (this.stuck_time > max_stuck_time) {
                say(agent, 'I\'m stuck!');
                this.stuck_time = 0;
                execute(this, agent, async () => {
                    // this used to kill the whole bot process after 10 s (48 disconnects in run 4): give up on the action instead
                    // building a bridge is slow, not stuck: drop the plan, keep the footing
                    if (survival.onPerch(bot)) { bot.pathfinder.stop(); bot.clearControlStates(); await survival.leavePerch(bot); return; }
                    const freed = await Promise.race([
                        skills.moveAway(bot, 5).then(() => true, () => false),
                        new Promise(r => setTimeout(() => r(false), 10000)),
                    ]);
                    if (freed) say(agent, 'I\'m free.');
                    else {
                        bot.pathfinder.stop();
                        bot.clearControlStates();
                        say(agent, 'Could not get unstuck, dropping that action.');
                    }
                });
            }
            this.last_time = Date.now();
        },
        unpause: function () {
            this.prev_location = null;
            this.stuck_time = 0;
            this.prev_dig_block = null;
        }
    },
    {
        name: 'cowardice',
        description: 'Run away from enemies. Interrupts all actions.',
        interrupts: ['all'],
        on: true,
        active: false,
        update: async function (agent) {
            const enemy = world.getNearestEntityWhere(agent.bot, entity => mc.isHostile(entity), 16);
            if (enemy && await world.isClearPath(agent.bot, enemy)) {
                say(agent, `Aaa! A ${enemy.name.replace("_", " ")}!`);
                execute(this, agent, async () => {
                    await skills.avoidEnemies(agent.bot, 24);
                });
            }
        }
    },
    {
        name: 'self_defense',
        description: 'Attack nearby enemies. Interrupts all actions.',
        interrupts: ['all'],
        on: true,
        active: false,
        update: async function (agent) {
            if (agent.bot.blockAt(agent.bot.entity.position.offset(0, 1.62, 0))?.name === 'water') return; // swim first, fight later
            // an angry enderman crosses 20 blocks in two seconds, the time it takes to get out of its reach
            const enemy = world.getNearestEntityWhere(agent.bot, entity => mc.isThreat(entity, agent.bot), 8) ?? world.getNearestEntityWhere(agent.bot, e => mc.angered(e) && !Object.values(agent.bot.players).some(p => p.entity && p.entity !== agent.bot.entity && p.entity.position.distanceTo(e.position) < agent.bot.entity.position.distanceTo(e.position)), 24);
            if (enemy && (mc.angered(enemy) || await world.isClearPath(agent.bot, enemy))) {
                say(agent, `Fighting ${enemy.name}!`);
                execute(this, agent, async () => {
                    await skills.defendSelf(agent.bot, 8);
                    await leaveTrouble(agent);
                });
            }
        }
    },
    {
        name: 'night_shelter',
        description: 'At dusk without a sword and iron armor, dig three blocks down and seal the top. Interrupts all actions.',
        interrupts: ['all'],
        on: true,
        active: false,
        last_try: 0,
        give_up_until: 0,
        update: async function (agent) {
            const bot = agent.bot;
            if (Date.now() - this.last_try < 6000 || Date.now() < this.give_up_until || bot.isSleeping) return;
            if (!shouldHeadHome(agent) && (!survival.nightLocked(bot) || !survival.isExposed(bot))) return;
            this.last_try = Date.now();
            say(agent, agent.base?.on ? 'Getting dark, heading inside.' : 'Night without gear, digging in.');
            execute(this, agent, async () => {
                if (await shelter(agent)) { this.last_try = Date.now(); return; }
                if (!survival.isNight(bot)) return; // on the way home, the sun is still up
                if (bot.interrupt_code) return;
                const result = await survival.digIn(bot);
                this.last_try = Date.now();
                console.log(`night_shelter: ${result}`);
                skills.log(bot, `Night shelter: ${result}.`);
                // trying again every 6 s cancelled every command, so bots on bare rock did nothing all night
                if (!/sealed$|interrupted/.test(result) || result === 'dug in, could not seal') this.give_up_until = Date.now() + 90000;
                // with no pickaxe there is nothing useful to do down here: wait it out without spending model calls
                const pick = bot.inventory.items().some(i => i.name.endsWith('_pickaxe'));
                bot.modes.pause('unstuck'); // it took sitting still for being stuck and dug the bot back out (15 times in one night)
                // with one the night is for mining: a third of the bots that had dug in went on to !stay. Whoever keeps a base sleeps instead
                const mines = pick && jobOf(agent).night === 'mine';
                if (result === 'sealed' && mines && !bot.interrupt_code) await skills.branchMine(bot, 2.5);
                while (result === 'sealed' && !mines && survival.isNight(bot) && !bot.interrupt_code)
                    await new Promise(r => setTimeout(r, 500));
            }, 12);
        }
    },
    {
        name: 'hunting',
        description: 'Hunt nearby animals when idle.',
        interrupts: ['action:followPlayer'],
        on: true,
        active: false,
        update: async function (agent) {
            const huntable = world.getNearestEntityWhere(agent.bot, entity => mc.isHuntable(entity), 8);
            if (huntable && await world.isClearPath(agent.bot, huntable)) {
                execute(this, agent, async () => {
                    say(agent, `Hunting ${huntable.name}!`);
                    await skills.attackEntity(agent.bot, huntable);
                });
            }
        }
    },
    {
        name: 'foraging',
        description: 'When hungry with no food, stop and hunt the nearest animal. Interrupts all actions.',
        interrupts: ['all'],
        on: true,
        active: false,
        last_try: 0,
        update: async function (agent) {
            const bot = agent.bot;
            if (bot.food >= 14 || Date.now() - this.last_try < 60000) return;
            const hasFood = bot.inventory.items().some(item => bot.registry.foodsByName[item.name]);
            if (hasFood) return; // auto-eat handles it
            const prey = world.getNearestEntityWhere(bot, entity => mc.isHuntable(entity), 48);
            if (!prey) return;
            this.last_try = Date.now();
            execute(this, agent, async () => {
                say(agent, `Hungry with no food, hunting ${prey.name}!`);
                await skills.attackEntity(bot, prey);
                await skills.pickupNearbyItems(bot);
            });
        }
    },
    {
        name: 'cooking',
        description: 'Cook raw meat when carrying 3+ and a furnace is near or can be made. Interrupts all actions.',
        interrupts: ['all'],
        on: true,
        active: false,
        last_try: 0,
        raw: ['beef', 'porkchop', 'mutton', 'chicken', 'rabbit', 'cod', 'salmon'],
        update: async function (agent) {
            // bots ate raw meat all game (zero cooking attempts in run 4); auto-eat prefers cooked food once it exists
            if (Date.now() - this.last_try < 120000) return;
            const bot = agent.bot;
            const inv = world.getInventoryCounts(bot);
            // bots carry 1-2 of several meats and eat them raw before any one type reaches 4: trigger on 3 of any mix, cook the biggest stack
            const rawTotal = this.raw.reduce((n, name) => n + (inv[name] || 0), 0);
            if (rawTotal < 3) return;
            const raw = this.raw.reduce((best, name) => (inv[name] || 0) > (inv[best] || 0) ? name : best, this.raw[0]);
            const hasFuel = ['coal', 'charcoal'].some(f => inv[f]) || Object.keys(inv).some(k => k.endsWith('_planks') || k.endsWith('_log'));
            const furnace = world.getNearestBlock(bot, 'furnace', 24) || inv['furnace'] || (inv['cobblestone'] || 0) >= 8;
            if (!hasFuel || !furnace) return;
            // without a furnace it needs a table to make one: it used to cut off obsidian mining just to fail here
            const ready = world.getNearestBlock(bot, 'furnace', 24) || inv['furnace'] || world.getNearestBlock(bot, 'crafting_table', 16) || inv['crafting_table'];
            if (!ready || slowDig(bot)) return;
            this.last_try = Date.now();
            execute(this, agent, async () => {
                if (!world.getNearestBlock(bot, 'furnace', 24) && !inv['furnace'])
                    await skills.craftRecipe(bot, 'furnace', 1);
                say(agent, `Cooking ${inv[raw]} ${raw}.`);
                await skills.smeltItem(bot, raw, inv[raw]);
            });
        }
    },
    {
        name: 'gear_up',
        description: 'Craft the best sword it can when it has none, and iron armor from spare iron. Interrupts all actions.',
        interrupts: ['all'],
        on: true,
        active: false,
        last_try: 0,
        update: async function (agent) {
            // scouts carried 9 diamonds and no sword, and kept dying looking for obsidian
            const bare = !agent.bot.inventory.items().some(i => i.name.endsWith('_pickaxe')); // nothing gets done without one
            if (Date.now() - this.last_try < (bare ? 8000 : 90000) || slowDig(agent.bot)) return;
            const bot = agent.bot;
            const inv = world.getInventoryCounts(bot);
            const has = name => (inv[name] || 0) > 0;
            const sticks = inv['stick'] || 0;
            // logs count too: craftRecipe turns them into planks. A bot with 8 logs and no pickaxe stood there and did nothing
            const planks = Object.keys(inv).reduce((n, k) => n + (k.endsWith('_planks') ? inv[k] : /_log$|^(crimson|warped)_stem$/.test(k) ? inv[k] * 4 : 0), 0);
            const table = world.getNearestBlock(bot, 'crafting_table', 16) || has('crafting_table');
            // solo_15 dug through the nether by hand for eight hours with 2 sticks, 13 blackstone and a table in its bag: only cobblestone counted
            const stone = Math.max(...['cobblestone', 'cobbled_deepslate', 'blackstone'].map(k => inv[k] || 0)) >= 3;
            const woodFor = head => (table ? 0 : 4) + (sticks >= 2 ? 0 : 2) + head;
            let craft = null;
            const bestSword = ['diamond_sword', 'iron_sword', 'stone_sword'].find(has);
            // diamonds go to the pickaxe first (obsidian needs it): only make the sword from what is left over
            const spareDiamonds = (inv['diamond'] || 0) - (has('diamond_pickaxe') ? 0 : 3);
            const anyPick = Object.keys(inv).some(k => k.endsWith('_pickaxe'));
            // the sword ate the planks for the pickaxe, and without a pickaxe nothing moves
            if (!anyPick) { if (stone && planks >= woodFor(0)) craft = 'stone_pickaxe'; else if (planks >= woodFor(3)) craft = 'wooden_pickaxe'; }
            // the last pickaxe is nearly through: make the next one before it breaks at the bottom of a mine
            else if (survival.pickUses(bot) < 100 && stone && planks >= woodFor(0)) craft = 'stone_pickaxe';
            else if (!has('iron_pickaxe') && !has('diamond_pickaxe') && (inv['iron_ingot'] || 0) >= 3 && (sticks >= 2 || planks >= 2)) craft = 'iron_pickaxe';
            else if (bestSword !== 'diamond_sword' && spareDiamonds >= 2 && (sticks || planks >= 2)) craft = 'diamond_sword';
            else if (!bestSword && (inv['iron_ingot'] || 0) >= 2 && (sticks || planks >= 2)) craft = 'iron_sword';
            else if (!bestSword && (inv['cobblestone'] || 0) >= 2 && (sticks || planks >= 2)) craft = 'stone_sword';
            else if (!bestSword && !has('wooden_sword') && planks >= 4) craft = 'wooden_sword';
            else {
                // armor pieces in order of protection per ingot, keeping 3 ingots back for a pickaxe
                const cost = { iron_chestplate: 8, iron_leggings: 7, iron_helmet: 5, iron_boots: 4 };
                const spare = (inv['iron_ingot'] || 0) - (has('iron_pickaxe') || has('diamond_pickaxe') ? 0 : 3);
                craft = Object.keys(cost).find(piece => !has(piece) && !bot.inventory.slots.some(s => s?.name === piece) && spare >= cost[piece]) || null;
            }
            const spareIron = (inv['iron_ingot'] || 0) - (has('iron_pickaxe') || has('diamond_pickaxe') ? 0 : 3);
            if (has('shield') && bot.inventory.slots[45]?.name !== 'shield') {
                const shield = bot.inventory.items().find(i => i.name === 'shield');
                if (shield) bot.equip(shield, 'off-hand').catch(() => {});
            }
            else if (!has('shield') && bot.inventory.slots[45]?.name !== 'shield' && bestSword && spareIron >= 1 && planks >= 6) craft = 'shield';
            if (!craft) return;
            // swords and armor need a crafting table: without one nearby, in hand, or 4 planks to make one, don't even try.
            // Failing every 90 s kept interrupting a scout until its self-prompt loop never came back.
            if (!table && planks < 4) return;
            this.last_try = Date.now();
            execute(this, agent, async () => {
                say(agent, `Gearing up: crafting ${craft}.`);
                if (!table) await skills.craftRecipe(bot, 'crafting_table', 1);
                if (/_(sword|pickaxe)$/.test(craft) && sticks < 2) await skills.craftRecipe(bot, 'stick', 1);
                const ok = await skills.craftRecipe(bot, craft, 1); // craftRecipe equips any armor it makes
                if (!ok) this.last_try = Date.now() + (bare ? 10000 : 210000); // back off 5 min after a failure
            });
        }
    },
    {
        name: 'tidy_bags',
        description: 'Throw away junk when the inventory is nearly full. Interrupts all actions.',
        interrupts: ['all'],
        on: true,
        active: false,
        last_try: 0,
        update: async function (agent) {
            const bot = agent.bot;
            if (Date.now() - this.last_try < 60000 || bot.inventory.emptySlotCount() > 4 || bot.currentWindow || !bot.entity.onGround || slowDig(bot) || building(agent)) return;
            if (!survival.junkList(bot).length) return;
            this.last_try = Date.now();
            execute(this, agent, async () => {
                const dropped = await survival.dropJunk(bot);
                skills.log(bot, dropped?.length ? `Bags were nearly full, buried the junk: ${dropped.join(', ')}.` : 'Bags are nearly full, but there is nowhere to bury junk here.');
            });
        }
    },
    {
        name: 'loot_chests',
        description: 'Open unopened loot chests within 16 blocks and take what is useful. Interrupts all actions.',
        interrupts: ['all'],
        on: true,
        active: false,
        last_look: 0,
        tries: {},
        update: async function (agent) {
            // the leader walked past a ruined portal chest that its own block list showed twice
            const bot = agent.bot;
            if (Date.now() - this.last_look < 3000 || bot.currentWindow || building(agent) || slowDig(bot) || bot.health < 10 || survival.nightLocked(bot)) return;
            this.last_look = Date.now();
            // three walks cut short by a zombie used to write a chest off for good, and real misses were repeated from the same spot 20 s later:
            // 263 of 436 walks to a chest ended without the chest
            const here = bot.entity.position, missed = this.missed ??= {};
            const pos = survival.unopenedChests(bot, 16).find(p => (this.tries[p] || 0) < 4 && !(missed[p]?.distanceTo(here) < 5) && !(heartOf(agent)?.distanceTo(p) < 45)); // his own chests are not loot
            if (!pos) return;
            // a dungeon with its spawner running is a fight against no end of mobs: only with armor and most of our health
            const cage = survival.nearSpawner(bot, 24);
            if (cage && cage.position.distanceTo(pos) < 10 && (survival.armorPieces(bot) < 3 || bot.health < 15)) {
                if (heartOf(agent)) { survival.markChest(bot, pos, 'unreachable'); (bot.avoid ??= []).push(cage.position); } // whoever keeps a base has no business there at all
                return;
            }
            this.last_look = Date.now() + 10000;
            execute(this, agent, async () => {
                await skills.lootChest(bot, pos);
                if (bot.interrupt_code || survival.chestState(bot, pos) === 'opened') return;
                this.tries[pos] = (this.tries[pos] || 0) + 1;
                missed[pos] = bot.entity.position.clone();
                if (this.tries[pos] >= 4) {
                    survival.markChest(bot, pos, 'unreachable'); // stop offering it: solo_13 spent minutes on a sunken one
                    skills.log(bot, `Giving up on the chest at ${pos}.`);
                }
            });
        }
    },
    {
        name: 'gear_back',
        description: 'Pick up your own things where you died, best first, junk out of the bag for them.',
        interrupts: ['all'],
        on: true,
        active: false,
        tries: 0,
        last: 0,
        update: function (agent) {
            const bot = agent.bot, d = recall(bot, 'drop');
            if (!d || d.dim !== dimension(bot) || Date.now() - this.last < 4000 || bot.entity.position.distanceTo(new Vec3(d.x, d.y, d.z)) > 12) return;
            const gear = () => gearAround(bot).filter(e => !survival.isBuried(e));
            if (!gear().length) return;
            if (this.tries >= 4) { // out of reach for now: look again in a minute, and only write it off after the fourth time
                this.tries = 0;
                this.last = Date.now() + 60000;
                this.rounds = (this.rounds || 0) + 1;
                if (this.rounds >= 4) { this.rounds = 0; remember(bot, 'drop', null); }
                return;
            }
            execute(this, agent, async () => {
                const all = await skills.recoverGear(bot, gear);
                this.last = Date.now();
                if (all) { this.tries = 0; remember(bot, 'drop', null); } else if (!bot.interrupt_code) this.tries++;
            });
        }
    },
    {
        name: 'item_collecting',
        description: 'Collect nearby items when idle.',
        interrupts: ['action:followPlayer'],
        on: true,
        active: false,

        wait: 2, // number of seconds to wait after noticing an item to pick it up
        prev_item: null,
        noticed_at: -1,
        update: async function (agent) {
            let item = world.getNearestEntityWhere(agent.bot, entity => entity.name === 'item' && !survival.isBuried(entity) && !survival.isJunkItem(entity.getDroppedItem?.()?.name), 8);
            let empty_inv_slots = agent.bot.inventory.emptySlotCount();
            if (item && item !== this.prev_item && await world.isClearPath(agent.bot, item) && empty_inv_slots > 1) {
                if (this.noticed_at === -1) {
                    this.noticed_at = Date.now();
                }
                if (Date.now() - this.noticed_at > this.wait * 1000) {
                    say(agent, `Picking up item!`);
                    this.prev_item = item;
                    execute(this, agent, async () => {
                        await skills.pickupNearbyItems(agent.bot);
                    });
                    this.noticed_at = -1;
                }
            }
            else {
                this.noticed_at = -1;
            }
        }
    },
    {
        name: 'torch_placing',
        description: 'Place torches when idle and there are no torches nearby.',
        interrupts: ['action:followPlayer'],
        on: true,
        active: false,
        cooldown: 5,
        last_place: Date.now(),
        update: function (agent) {
            if (world.shouldPlaceTorch(agent.bot)) {
                if (Date.now() - this.last_place < this.cooldown * 1000) return;
                execute(this, agent, async () => {
                    const pos = agent.bot.entity.position;
                    await skills.placeBlock(agent.bot, 'torch', pos.x, pos.y, pos.z, 'bottom', true);
                });
                this.last_place = Date.now();
            }
        }
    },
    {
        name: 'elbow_room',
        description: 'Move away from nearby players when idle.',
        interrupts: ['action:followPlayer'],
        on: true,
        active: false,
        distance: 0.5,
        update: async function (agent) {
            if (Date.now() - (this.last_try || 0) < 30000) return;
            const player = world.getNearestEntityWhere(agent.bot, entity => entity.type === 'player', this.distance);
            if (player) {
                this.last_try = Date.now();
                execute(this, agent, async () => {
                    // wait a random amount of time to avoid identical movements with other bots
                    const wait_time = Math.random() * 1000;
                    await new Promise(resolve => setTimeout(resolve, wait_time));
                    if (player.position.distanceTo(agent.bot.entity.position) < this.distance) {
                        await Promise.race([skills.moveAwayFromEntity(agent.bot, player, 2).catch(() => {}), new Promise(r => setTimeout(r, 4000))]);
                        agent.bot.pathfinder.setGoal(null);
                    }
                });
            }
        }
    },
    {
        name: 'idle_staring',
        description: 'Animation to look around at entities when idle.',
        interrupts: [],
        on: true,
        active: false,

        staring: false,
        last_entity: null,
        next_change: 0,
        update: function (agent) {
            const entity = agent.bot.nearestEntity();
            let entity_in_view = entity && entity.position.distanceTo(agent.bot.entity.position) < 10 && entity.name !== 'enderman';
            if (entity_in_view && entity !== this.last_entity) {
                this.staring = true;
                this.last_entity = entity;
                this.next_change = Date.now() + Math.random() * 1000 + 4000;
            }
            if (entity_in_view && this.staring) {
                let isbaby = entity.type !== 'player' && entity.metadata[16];
                let height = isbaby ? entity.height/2 : entity.height;
                agent.bot.lookAt(entity.position.offset(0, height, 0));
            }
            if (!entity_in_view)
                this.last_entity = null;
            if (Date.now() > this.next_change) {
                // look in random direction
                this.staring = Math.random() < 0.3;
                if (!this.staring) {
                    const yaw = Math.random() * Math.PI * 2;
                    const pitch = (Math.random() * Math.PI/2) - Math.PI/4;
                    agent.bot.look(yaw, pitch, false);
                }
                this.next_change = Date.now() + Math.random() * 10000 + 2000;
            }
        }
    },
    {
        name: 'cheat',
        description: 'Use cheats to instantly place blocks and teleport.',
        interrupts: [],
        on: false,
        active: false,
        update: function (agent) { /* do nothing */ }
    }
];

// 2 min cap (was none): a stuck reflex (chasing prey through water) kept the bot busy forever, so self-prompting never resumed
async function execute(mode, agent, func, timeout=2) {
    if (agent.self_prompter.isActive())
        agent.self_prompter.stopLoop();
    let interrupted_action = agent.actions.currentActionLabel;
    mode.active = true;
    let code_return = await agent.actions.runAction(`mode:${mode.name}`, async () => {
        await func();
    }, { timeout });
    mode.active = false;
    console.log(`Mode ${mode.name} finished executing, code_return: ${code_return.message}`);

    let should_reprompt = 
        interrupted_action && // it interrupted a previous action
        !agent.actions.resume_func && // there is no resume function
        !agent.self_prompter.isActive() && // self prompting is not on
        !code_return.interrupted; // this mode action was not interrupted by something else

    if (should_reprompt) {
        // auto prompt to respond to the interruption
        let role = convoManager.inConversation() ? agent.last_sender : 'system';
        let logs = agent.bot.modes.flushBehaviorLog();
        agent.handleMessage(role, `(AUTO MESSAGE)Your previous action '${interrupted_action}' was interrupted by ${mode.name}.
        Your behavior log: ${logs}\nRespond accordingly.`);
    }
}

let _agent = null;
const modes_map = {};
for (let mode of modes_list) {
    modes_map[mode.name] = mode;
}

class ModeController {
    /*
    SECURITY WARNING:
    ModesController must be reference isolated. Do not store references to external objects like `agent`.
    This object is accessible by LLM generated code, so any stored references are also accessible.
    This can be used to expose sensitive information by malicious prompters.
    */
    constructor() {
        this.behavior_log = '';
    }

    exists(mode_name) {
        return modes_map[mode_name] != null;
    }

    setOn(mode_name, on) {
        modes_map[mode_name].on = on;
    }

    isOn(mode_name) {
        return modes_map[mode_name].on;
    }

    pause(mode_name) {
        modes_map[mode_name].paused = true;
    }

    unpause(mode_name) {
        const mode = modes_map[mode_name];
        //if  unpause func is defined and mode is currently paused
        if (mode.unpause && mode.paused) {
            mode.unpause();
        }
        mode.paused = false;
    }

    unPauseAll() {
        for (let mode of modes_list) {
            if (mode.paused) console.log(`Unpausing mode ${mode.name}`);
            this.unpause(mode.name);
        }
    }

    getMiniDocs() { // no descriptions
        let res = 'Agent Modes:';
        for (let mode of modes_list) {
            let on = mode.on ? 'ON' : 'OFF';
            res += `\n- ${mode.name}(${on})`;
        }
        return res;
    }

    getDocs() {
        let res = 'Agent Modes:';
        for (let mode of modes_list) {
            let on = mode.on ? 'ON' : 'OFF';
            res += `\n- ${mode.name}(${on}): ${mode.description}`;
        }
        return res;
    }

    async update() {
        if (_agent.isIdle()) {
            this.unPauseAll();
        }
        const { waits } = jobOf(_agent);
        for (let mode of modes_list) {
            let interruptible = mode.interrupts.some(i => i === 'all') || mode.interrupts.some(i => i === _agent.actions.currentActionLabel);
            if (_agent.bot.game?.gameMode === 'creative' && mode.name !== 'idle_staring') continue; // nothing to fear, nothing to gather: at night they dug shelters into the city
            if (waits.includes(mode.name)) continue; // job.js says who may cut in on what he is doing
            if (mode.on && !mode.paused && !mode.active && (_agent.isIdle() || interruptible)) {
                await mode.update(_agent);
            }
            if (mode.active) break;
        }
    }

    flushBehaviorLog() {
        const log = this.behavior_log;
        this.behavior_log = '';
        return log;
    }

    getJson() {
        let res = {};
        for (let mode of modes_list) {
            res[mode.name] = mode.on;
        }
        return res;
    }

    loadJson(json) {
        for (let mode of modes_list) {
            if (json[mode.name] != undefined) {
                mode.on = json[mode.name];
            }
        }
    }
}

export function initModes(agent) {
    _agent = agent;
    // the mode controller is added to the bot object so it is accessible from anywhere the bot is used
    agent.bot.modes = new ModeController();
    if (agent.task) {
        agent.bot.restrict_to_inventory = agent.task.restrict_to_inventory;
    }
    let modes_json = agent.prompter.getInitModes();
    if (modes_json) {
        agent.bot.modes.loadJson(modes_json);
    }
}
