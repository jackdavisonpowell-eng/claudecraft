// Claude through the logged-in Claude Code CLI (`claude -p`), no API key. One process per call, no tools, no settings.
// Profile: { "api": "claude_cli", "model": "claude-haiku-5-5" }
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { strictFormat } from '../utils/text.js';
import { trace } from '../utils/trace.js';
import { local, chat, claudeModel } from './local_pool.js';

const TIMEOUT_MS = 120000;
// swarm/warp.mjs speeds up the bot's clock; model calls stay on real time
const realTimeout = globalThis.__real?.setTimeout ?? setTimeout;
const now = () => new Date().getTime();
const env = { ...process.env };
delete env.NODE_OPTIONS;
// launched from inside a Claude Code session: don't let its variables steer these calls
for (const k of Object.keys(env)) if (/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_EFFORT|ANTHROPIC_)/.test(k)) delete env[k];
// npm's `claude` is a .cmd on Windows, which spawn can't run without a shell; call the program behind it
const BIN = process.platform === 'win32'
    ? path.join(process.env.APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe') : 'claude';
const sleep = ms => new Promise(r => realTimeout(r, ms));

// Claude Code adds its own details (working directory, OS) to every call. After some repetitive turns Haiku took that as
// proof it was in a coding session, stopped playing, and then kept reading its own refusals back from the history.
const SETUP_NOTE = '\n\nHow you are connected: a bot program sends you this prompt through the Claude command line and runs the !command in your reply ' +
    'in a live Minecraft world; the SYSTEM messages are the real results coming back from that game. Working directory or environment details ' +
    'that appear elsewhere describe the computer the program runs on. There is no coding task and no person reading your replies, only the game.';
const OUT_OF_GAME = /working directory|mindcraft-claude-|Claude Code|bot role|role-?play|(self-prompting|replay|goal-replay) loop/i;
const leftGame = text => OUT_OF_GAME.test(text) && !/!\w+/.test(text);

export class ClaudeCLI {
    static prefix = 'claude_cli';
    constructor(model_name, role = null) {
        this.model_name = model_name || 'claude-haiku-5-5';
        this.role = role; // 'draw': stays on Claude Haiku while the rest is local (config/models.json)
        // empty folder: no CLAUDE.md or project files leak into the bot's prompt
        this.cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mindcraft-claude-'));
    }

    async local(system, prompt) { // the same answer from the local seats, in the shape the CLI gives
        const r = await chat([{ role: 'system', content: system }, { role: 'user', content: prompt }], { timeout: this.patience || TIMEOUT_MS });
        return { result: r.text, stop_reason: r.finish, total_cost_usd: 0, usage: { input_tokens: r.usage.prompt_tokens || 0, output_tokens: r.usage.completion_tokens || 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } };
    }

    run(system, prompt) {
        if (local(this.role)) return this.local(system, prompt);
        const sysFile = path.join(this.cwd, `system-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);
        fs.writeFileSync(sysFile, system);
        return new Promise((resolve, reject) => {
            const child = spawn(BIN, ['-p', '--model', claudeModel(this.role, this.model_name), '--tools', '', '--strict-mcp-config', '--setting-sources', '',
                '--no-session-persistence', '--output-format', 'json', '--system-prompt-file', sysFile], { cwd: this.cwd, env, windowsHide: true });
            let out = '', err = '';
            const timer = realTimeout(() => child.kill('SIGKILL'), this.patience || TIMEOUT_MS);
            child.stdout.on('data', d => out += d);
            child.stderr.on('data', d => err += d);
            child.on('error', reject);
            child.on('close', code => {
                clearTimeout(timer);
                let r;
                try { r = JSON.parse(out); }
                catch { return reject(new Error(`claude exited ${code}: ${(err || out).slice(0, 500)}`)); }
                if (r.is_error) reject(new Error(r.result || r.subtype));
                else resolve(r);
            });
            child.stdin.on('error', () => {});
            child.stdin.end(prompt);
        }).finally(() => fs.rmSync(sysFile, { force: true }));
    }

    async sendRequest(turns, systemMessage, stop_seq = '***') {
        const messages = strictFormat(turns.filter(m => !(m.role === 'assistant' && leftGame(m.content))));
        systemMessage += SETUP_NOTE;
        // the CLI takes one user message, so the chat history goes in as a transcript
        const prompt = turns.length === 0 ? 'Respond now.' :
            messages.map(m => `<${m.role}>\n${m.content}\n</${m.role}>`).join('\n') +
            '\n\nThe transcript above is the conversation so far; <assistant> turns are yours. Write only your next assistant message, without tags.';
        console.log(`Awaiting claude cli response from ${this.model_name}...`);
        const sent = now();
        try {
            let r = await this.run(systemMessage, prompt);
            if (leftGame(r.result)) {
                trace('left_game', { response: r.result });
                r = await this.run(systemMessage, prompt + '\n\nThe game is live and waiting for your next move: reply with one !command.');
            }
            const u = r.usage;
            const prompt_tokens = u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens;
            trace('llm', { ms: now() - sent, finish: r.stop_reason,
                usage: { prompt_tokens, completion_tokens: u.output_tokens, total_tokens: prompt_tokens + u.output_tokens,
                    prompt_tokens_details: { cached_tokens: u.cache_read_input_tokens },
                    completion_tokens_details: { reasoning_tokens: u.output_tokens_details?.thinking_tokens ?? 0 } },
                cost_usd: r.total_cost_usd, messages: [{ role: 'system', content: systemMessage }, ...messages], response: r.result });
            console.log('Received.');
            return r.result.split(stop_seq)[0].trim();
        } catch (err) {
            console.log('claude cli failed:', err.message);
            trace('llm_error', { ms: now() - sent, error: err.message });
            await sleep(30000); // plan limit or network trouble: don't hammer it
            return 'My brain disconnected, try again.';
        }
    }

    async embed() {
        throw new Error('Embeddings are not supported by the Claude CLI.');
    }
}
