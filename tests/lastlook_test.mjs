// The window shape, the reasons why a block would not stay, and reading the answer of the last look. node tests/lastlook_test.mjs
import assert from 'assert';
import { shapes } from '../mindcraft/src/agent/building/shapes.js';
import { reason, read } from '../mindcraft/src/agent/building/review.js';
const at = (r, x, y, z) => r.cells.find(c => c.x === x && c.y === y && c.z === z)?.block;
let r = shapes('walls 0 0 0 8 5 8 stone_bricks\nwindow 3 2 0 5 3 0 glass_pane');
assert.deepEqual(r.problems, []);
assert.equal(at(r, 4, 2, 0), 'glass_pane');
assert.equal(at(r, 2, 2, 0), 'stone_bricks');
r = shapes('box 0 0 0 8 5 2 stone_bricks\nwindow 3 2 0 5 3 2 glass'); // a thick wall
assert.equal(at(r, 4, 2, 1), 'glass');
assert.equal(at(r, 4, 2, 0), undefined);
assert.equal(at(r, 4, 2, 2), undefined);
r = shapes('walls 0 0 0 8 5 8 stone_bricks\nwindow 3 2 4 5 3 4 glass'); // in the middle of the room: no glass in the air
assert.equal(r.problems.length, 1);
assert.equal(at(r, 4, 2, 4), undefined);
r = shapes('walls 0 0 0 8 5 8 stone_bricks\nmirror x 4\nwindow 0 2 3 0 3 5 glass\nend'); // both sides
assert.equal(at(r, 0, 2, 4), 'glass');
assert.equal(at(r, 8, 2, 4), 'glass');
const world = { '0,1,0': 'stone', '5,1,5': 'quartz_block' }, look = (x, y, z) => world[`${x},${y},${z}`] || null;
assert.match(reason({ block: 'lantern', pos: { x: 3, y: 4, z: 3 } }, look), /nothing above or below/);
assert.match(reason({ block: 'poppy', pos: { x: 5, y: 2, z: 5 } }, look), /does not grow on quartz block/);
assert.match(reason({ block: 'wall_torch', pos: { x: 9, y: 2, z: 9 } }, look), /no wall beside/);
const a = read('VERDICT A squat hall.\nSCORE 6\nPART 2\nWHY the entrance is dark\n```\nset 1 2 3 lantern\nset 1 2 4 lantern\n```\nPART 1\nWHY blank wall\n```\nwindow 1 2 0 3 3 0 glass\n```');
assert.deepEqual([a.score, a.fixes.length, a.fixes[0].part, a.fixes[1].lines], [6, 2, 2, 'window 1 2 0 3 3 0 glass']);
assert.equal(read('VERDICT Good.\nSCORE 9').fixes.length, 0);
console.log('ok');
