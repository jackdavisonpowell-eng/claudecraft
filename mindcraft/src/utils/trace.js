// Append-only JSONL trace of every LLM call and action result, for analyzing swarm runs.
// Enabled when the agent's settings carry trace_file (set by swarm/trace.mjs).
import fs from 'fs';
import settings from '../agent/settings.js';

export function trace(event, data) {
    if (!settings.trace_file) return;
    try {
        fs.appendFileSync(settings.trace_file, JSON.stringify({ ts: new Date().toISOString(), event, ...data }) + '\n');
    } catch (err) {
        console.error('trace write failed:', err.message);
    }
}
