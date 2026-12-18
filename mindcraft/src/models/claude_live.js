// One running conversation with Claude through the logged-in Claude Code program: no API key, remembers what was said, and
// takes pictures. No tools, no settings, no project files: it can talk, nothing else.
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { local, chat, claudeModel } from './local_pool.js';

const env = { ...process.env };
delete env.NODE_OPTIONS;
for (const k of Object.keys(env)) if (/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_EFFORT|ANTHROPIC_)/.test(k)) delete env[k];
const BIN = process.platform === 'win32' ? path.join(process.env.APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe') : 'claude';

export class LiveClaude {
    // role "brain": stays on Claude when config/models.json says brain sonnet; everyone else follows its "use"
    constructor({ model = 'claude-sonnet-5-5', system, effort = null, patience = 240000, role = null }) { Object.assign(this, { model, system, effort, patience, role, waiting: null, queue: Promise.resolve(), tokens: 0, cost: 0, history: [] }); }
    // the same conversation on the local seats: the history lives here; only the newest picture is sent again
    async local(text, pictures) {
        this.history.forEach(m => { if (Array.isArray(m.content)) m.content = m.content.filter(p => p.type === 'text').map(p => p.text).join('\n') + '\n(a picture was here)'; });
        this.history.push({ role: 'user', content: pictures.length ? [...pictures.map(d => ({ type: 'image_url', image_url: { url: `data:image/png;base64,${d}` } })), { type: 'text', text }] : text });
        while (this.history.length > 12) this.history.splice(0, 2); // every turn brings the whole world along again, so a short past keeps answers fast
        try {
            const r = await chat([{ role: 'system', content: this.system }, ...this.history], { timeout: this.patience });
            this.history.push({ role: 'assistant', content: r.text });
            this.tokens += r.usage.completion_tokens || 0;
            return r.text;
        } catch (err) { this.history.pop(); throw err; }
    }
    open() {
        const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'minecraft-claude-')), file = path.join(cwd, 'system.txt');
        fs.writeFileSync(file, this.system);
        const child = this.child = spawn(BIN, ['-p', '--model', claudeModel(this.role, this.model), '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--system-prompt-file', file, ...(this.effort ? ['--effort', this.effort] : [])], { cwd, env, windowsHide: true });
        let rest = '', err = '';
        child.stdout.on('data', d => {
            const lines = (rest + d).split('\n');
            rest = lines.pop();
            for (const l of lines) {
                let m;
                try { m = JSON.parse(l); } catch { continue; }
                if (m.type !== 'result') continue;
                this.tokens += m.usage?.output_tokens || 0;
                this.cost = m.total_cost_usd || this.cost;
                if (m.is_error) this.waiting?.no(new Error(String(m.result || m.subtype).slice(0, 300))); else this.waiting?.ok(m.result);
            }
        });
        child.stderr.on('data', d => { err = (err + d).slice(-500); });
        child.stdin.on('error', () => {});
        child.on('error', e => this.waiting?.no(e));
        child.on('close', code => { const mine = this.child === child; if (mine) this.child = null; if (mine) this.waiting?.no(new Error(`claude ended ${code}: ${err}`)); fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 3 }); });
    }
    // `pictures` = [png as base64]. One question at a time, the next one waits
    ask(text, pictures = []) { const r = this.queue.then(() => this.send(text, pictures)); this.queue = r.catch(() => {}); return r; }
    send(text, pictures) {
        if (local(this.role)) return this.local(text, pictures);
        if (!this.child) this.open();
        return new Promise((ok, no) => {
            const timer = setTimeout(() => { this.child?.kill(); no(new Error('claude took too long')); }, this.patience), end = f => v => { clearTimeout(timer); this.waiting = null; f(v); };
            this.waiting = { ok: end(ok), no: end(no) };
            this.child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: [...pictures.map(data => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data } })), { type: 'text', text }] } }) + '\n');
        });
    }
    close() { const c = this.child; this.child = null; try { c?.stdin.end(); } catch { /* gone */ } }
}
