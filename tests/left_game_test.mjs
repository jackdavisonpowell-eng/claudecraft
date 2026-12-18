// Replays the exact prompts where bots quit playing, through the fixed connector. Costs a few Haiku calls.
// Usage: node tests/left_game_test.mjs <runId>
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(path.join(ROOT, 'mindcraft'));
const { ClaudeCLI } = await import('../mindcraft/src/models/claude_cli.js');
const cases = [];
for (const d of fs.readdirSync(path.join(ROOT, 'swarm/runs', process.argv[2])).filter(f => f.startsWith('bot-'))) {
    const f = path.join(ROOT, 'swarm/runs', process.argv[2], d, 'trace.jsonl');
    for (const l of fs.readFileSync(f, 'utf8').split('\n')) if (l.includes('"event":"llm"')) { const e = JSON.parse(l); if (/^You are an AI/.test(e.messages[0].content) && !/!\w+/.test(e.response)) cases.push([d, e]); }
}
const m = new ClaudeCLI('claude-haiku-5-5');
const out = await Promise.all(cases.slice(0, 12).map(async ([d, e]) => [d, e.response, await m.sendRequest(e.messages.slice(1), e.messages[0].content)]));
for (const [d, was, now] of out) console.log(/!\w+/.test(now) ? 'PASS' : 'FAIL', d, '| was:', was.replace(/\s+/g, ' ').slice(0, 70), '| now:', now.replace(/\s+/g, ' ').slice(0, 110));
process.exit(0);
