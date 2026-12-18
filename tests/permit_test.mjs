// Which sentences give a helper leave to take down what a player built. No server, no model. Usage: node tests/permit_test.mjs
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(path.join(ROOT, 'mindcraft'));
const { leaveToTearDown } = await import(pathToFileURL(path.join(ROOT, 'mindcraft/src/agent/claims.js')).href);
const yes = ['tear down that wall', 'tear that wall down', 'scout can you take down the old shed', 'ok now demolish this', 'pls remove the cobblestone wall', 'knock it down', 'get rid of that tower', 'i need you to tear down my house', 'grab an axe and then take the roof down', 'break down that log wall by the river'];
const no = ['dont break my house, just get logs', "don't tear down the wall", 'can you chop down some trees and get me 20 logs', 'cut down a tree for me', 'cut down that tree by my house', 'my pickaxe is about to break, get me 12 cobblestone', 'get me 10 oak planks', 'pick up some cobble',
    'a creeper is going to destroy my house', 'why did you break my wall', 'if you break my house i will be mad', 'the zombies broke the door', 'stop and leave the wall', 'take out the trash', 'get rid of the creeper by my house', 'cut the logs up', 'break some stone for the wall', 'i love what you did with the roof', 'we should build that wall and break the ice', 'remove the dirt from my house'];
let bad = 0;
for (const [list, want] of [[yes, true], [no, false]]) for (const s of list) if (leaveToTearDown(s, 'scout') !== want) { bad++; console.log(`FAIL ${want ? 'should be leave' : 'should not be leave'}: ${s}`); }
console.log(bad ? `${bad} failed` : `PASS ${yes.length + no.length} sentences`);
process.exit(bad ? 1 : 0);
