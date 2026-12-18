// Ladder scoreboard for a swarm run, printed once. For a live page see board.mjs.
// Usage: node swarm/score.mjs [runId]
import { LADDER, scoreRun } from './ladder.mjs';

const { runId, started, rows } = scoreRun(process.argv[2]);
const start = new Date(started);
const minutes = t => `${Math.round((new Date(t) - start) / 60000)}m`;

console.log(`run ${runId}  (started ${start.toLocaleTimeString()}, now +${minutes(new Date())})\n`);
console.log('bot         rung   pts  reached           at     deaths  played  restarts');
for (const r of rows) {
    const name = r.rung >= 0 ? LADDER[r.rung].rung : '-';
    console.log(`${r.name.padEnd(11)} ${String(r.rung + 1).padStart(2)}/${LADDER.length}  ${String(r.points ?? 0).padStart(3)}  ${name.padEnd(16)}  ${(r.when ? minutes(r.when) : '').padStart(5)}  ${String(r.deaths ?? '').padStart(6)}  ${String(r.playMin ?? '').padStart(4)}m  ${String(r.restarts ?? '').padStart(8)}`);
}
