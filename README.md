# claudecraft

LLM agents that play Minecraft and build things that belong in the land: houses, villages, whole cities and a sleeping dragon on its gold, planned by a model and placed block by block by code. Runs on Claude or on local open-weight models (Qwen4 on a pool of home GPUs), built on top of [Mindcraft](https://github.com/mindcraft-bots/mindcraft).

![Builds before and after the terrain pass: a castle in the jungle, a dragon lair](docs/terrain-before-after.png)

*Before: builds sat on flat plates. After: the ground is eased up to the walls and the land grows back in around them.*

![A windmill and a house, before and after the last-look repair pass](docs/last-look-before-after.png)

*The last look: after building, the agent checks its own work against the plan and repairs what's off.*

This is a hobby project and no longer in active development (last version 2.16.3).

## Where it started

Goal: the first Ender Dragon kill by a **local** model. One open-weight model (Qwen4-35B-A3B) on one 12 GB GPU, driving Minecraft bots through [Mindcraft](https://github.com/mindcraft-bots/mindcraft).

A frontier team has done it: four Gemini agents killed the dragon in one 27-hour run (Oct 2026). The best local result I could find stops at iron. This repo is the harness, the swarm and the scoreboard for closing that gap.

## One copy, every team

This folder is the main copy of the bot code. Every game runs from it, whatever the model or the team shape:

```
node swarm/launch.mjs 20 --shared --profile haiku --name solo      # everyone alone, one world
node swarm/launch.mjs 5 --team --profile haiku --name haiku        # one team
node swarm/launch.mjs 5 --team --profile qwen4 --name autogod      # one team on the local model
```

A second game on the same machine needs its own ports: set `SWARM_PORT_OFFSET` (default 80) for every swarm command of that game, and give it its own clone, since `swarm/runs/latest.txt` names one run.

How a fix gets in:

1. Look in `bugs/BUGS.md` and `git log` first. It may be solved already.
2. Work in a git worktree. `mindcraft/src` here is live: a bot that restarts itself loads whatever is on disk.
3. Test it, merge it, raise `VERSION`, and add the bug's id to `bugs/notes.json` with that version.
4. Run `node swarm/restart-bots.mjs`. The ledger (`node swarm/bugs.mjs`) compares the rate per bot-hour before and after.

## Why stock Mindcraft + a local model fails

Day one, everything that went wrong was the harness, not the model:

| Failure | Cause | Fix here |
|---|---|---|
| Bot "can't craft sticks", inventory "lying" | Mineflayer **4.39.0** desyncs the inventory when a craft runs more than one batch. 4.34-4.38 are fine. Mindcraft's `^4.33.0` pulls in 4.39. | Pinned `mineflayer` to exactly 4.38.0. Repro: `tests/craft_repro.mjs`. |
| Asked for a mansion, placed zero blocks | Qwen4 reasoned for 18K+ tokens on one request. Mindcraft sends no `max_tokens`. | `max_tokens: 8192`, 5 min timeout, 1 retry (`src/models/vllm.js`). |
| Bot kicked mid-build | It echoed a long `!newAction` plan into chat. Mindcraft splits it into ~12 messages at once and the server kicks for spam. | In-game chat capped at 250 chars. The full text still goes to the log. |

## The swarm

The model writes a program in under a minute, then sits idle while the bot runs it for minutes. So one seat can drive several bots. `swarm/launch.mjs N` starts N fresh worlds (random seeds) and one bot per world, all sharing one OpenAI-compatible endpoint. Every bot's goal is to beat the game.

`swarm/score.mjs` (and the live board, `swarm/board.mjs`) scores each bot on a 25-rung ladder in 8 phases:

- **wood:** log, crafting table, wooden pickaxe
- **stone:** cobblestone, stone pickaxe, furnace
- **survive:** bed, full day alive
- **iron:** iron ore, iron ingot, iron pickaxe, iron armor, bucket
- **diamond:** diamond, diamond pickaxe
- **portal:** 10 obsidian, flint and steel, NETHER
- **nether:** fortress, blaze rod, ender pearl
- **end:** eye of ender, stronghold, the end, DRAGON

Scores come from the server's own advancement and stats files, so a bot can't claim a rung it didn't earn. The files autosave about every 5 minutes, so scores can lag the game.

```
bot         rung  reached          at     deaths  played
autogod_1    4/12  stone pickaxe       4m       0     5m
autogod_3    3/12  wooden pickaxe      3m       0     5m
```

## Building

The model draws floor plans and has the ideas. Code does everything a language model is bad at: counting, closing walls, stairs, doors, ladders, materials, and checking the result block by block. Nothing is copied from a template.

| Ask for | Mode | What happens |
|---|---|---|
| "build me a cosy house with a porch" | survival | Draws it with materials that grow nearby, then chops, digs, smelts and crafts what it needs, builds, tidies up and walks through it. |
| the same | creative | Flies, uses any block, picks the flattest dry spot close by and fits the house to the ground. |
| "build a village" / "a city" (`!buildTown`) | creative | Surveys the land, plans streets, square, wall, gates, fields and plots around hills and water, then a crew builds it. Every building is drawn separately. |

Outside the game: `node swarm/world.mjs myworld` keeps a test world open, `node tools/city.mjs myworld mytown city --size 208` builds a city in it. Stop it whenever you like: the same command carries on where it was. List more than one model server in `config/seats.json` and the drawings are shared between them. `node tools/seats.mjs all` (or `volta`, `pascal`, `claude`, `brain sonnet`) moves every model call in the harness onto the local seats as one pool, live, without a restart. `node tools/people.mjs myworld <town folder>` lets people move into it, one for every bed they can walk to, each with a name, work and a day; `--look` only says who would live where, `--remove` takes them away again.

`python tools/shot.py` makes a picture of a piece of world from your own game's textures. `tests/door_test.mjs` sends a survival player through every door of a town.

## A helper who plays along

`node swarm/world.mjs friends` keeps a world open, `node swarm/companion.mjs friends --port <its port>` sends in a helper (and a stand-in player, until a real one joins). With `!keepBase` he keeps a survival base by himself between orders: one building after another, each bigger once he has the gear for it, a wheat field, a bed, iron tools and armor.

- **One job table** (`mindcraft/src/agent/job.js`): what he is doing decides which reflexes wait, pause or go off. No more label checks all over.
- **What others built stays standing** (`mindcraft/src/agent/claims.js`): he does not mine it, dig through it, tidy it up or loot it. He knows what he placed himself (`bots/<name>/placed.json`). "Tear down that wall" from a player is leave to do it, for what stands around that player. Off in solo runs, where villages are there to be used.
- Not covered: thick walls of plain dirt or stone, and while he carries out any order from a player he may open that player's chests.

Tests for it: `tests/job_test.mjs`, `tests/permit_test.mjs` (no server), `tests/claims_test.mjs` (throwaway server).

## Setup (Windows)

1. Put a portable Java 21 in `runtime/java` and Node 22 LTS in `runtime/node`. Mindcraft warns that Node 24+ breaks its native dependencies.
2. Put the vanilla 1.21.6 `server.jar` in `server/`, and accept the Minecraft EULA yourself.
3. `mindcraft/src`, `patches`, `settings.js` and `package.json` are tracked here. Get the rest of Mindcraft (commit e1c1fc3) without overwriting them, then install:
   ```
   git clone https://github.com/mindcraft-bots/mindcraft upstream && git -C upstream checkout e1c1fc3
   cp -rn upstream/. mindcraft/ && cd mindcraft && npm install
   ```
4. Copy `config/qwen4.example.json` to `mindcraft/profiles/qwen4.json` and point `url` at your OpenAI-compatible endpoint.
5. Run `node swarm/launch.mjs 5`, then `node swarm/score.mjs`, then `node swarm/stop.mjs`.

## Layout

- `swarm/`: launch, score, live board (`board.mjs`, localhost:3100), stop, and `configure.mjs --viewer --trace` for running bots.
- `runs/<run>/world-<i>/trace.jsonl`: every LLM call (prompt, reasoning, answer, tokens, latency) and action result.
- `tests/craft_repro.mjs`: the Mineflayer crafting regression.
- `tests/inspect_area.mjs`: block counts in a live world.
- `tell.mjs`: send a bot a chat message through its MindServer.
- `swarm/arena.mjs`: board and spectator camera for a shared world (localhost:3180).
- `swarm/bugs.mjs`: the bug ledger. `bugs/notes.json` records which version fixed what.
- `mindcraft/src`: Mindcraft with our changes, tracked directly.

## Next

1. A shared skill library: the best bots' saved skills seed the next generation.
2. Checking every action against real game state.
3. Thinking budgets sized to the task.
4. Letting the bot look at its own builds (Qwen4 takes images).

## License

MIT, see `LICENSE`. The Mindcraft code under `mindcraft/` keeps its own MIT license (`mindcraft/LICENSE`).
