// Runs the Minecraft server and keeps its console, so other scripts can send commands and stop it cleanly
// (a detached Windows process has no console to press Ctrl+C in, and rcon would need a password).
// Usage: node swarm/host.mjs <worldDir> <controlPort> <server.jar> [java args...]
// POST /cmd (one command per line) and POST /stop, both with header x-arena: 1 so web pages can't call it.
import { spawn } from 'child_process';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { JAVA } from './platform.mjs';

const [dir, port, jar, ...jvm] = process.argv.slice(2);
const log = fs.createWriteStream(path.join(dir, 'server.log'), { flags: 'a' });
const java = spawn(JAVA, [...jvm, '-jar', jar, 'nogui'], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
java.stdout.pipe(log, { end: false });
java.stderr.pipe(log, { end: false });
java.stdin.on('error', () => {});
java.on('exit', code => { log.end(`[host] server exited ${code}\n`, () => process.exit(0)); });

http.createServer((req, res) => {
    if (req.method !== 'POST' || req.headers['x-arena'] !== '1') { res.writeHead(403); return res.end(); }
    let body = '';
    req.on('data', d => { body += d; });
    req.on('end', () => {
        if (req.url === '/stop') java.stdin.write('save-all flush\nstop\n');
        else for (const line of body.split('\n')) if (line.trim()) java.stdin.write(line.trim() + '\n');
        res.end('ok');
    });
}).listen(Number(port), '127.0.0.1');
