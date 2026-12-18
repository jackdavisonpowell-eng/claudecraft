// Windows uses the portable runtimes in runtime/; Linux uses the system java and the node running this script.
import { execSync } from 'child_process';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
export const JAVA = WIN ? path.join(ROOT, 'runtime', 'java', 'bin', 'java.exe') : 'java';
export const NODE = WIN ? path.join(ROOT, 'runtime', 'node', 'node.exe') : process.execPath;

// Kill a process and its children. Throws if it is already gone.
export function killTree(pid) {
    if (WIN) execSync(`taskkill /T /F /PID ${pid}`, { stdio: 'ignore' });
    else process.kill(-Number(pid), 'SIGTERM'); // everything is spawned detached, so each pid leads its own group
}

export function portOwners(port) {
    try {
        if (!WIN) return [...new Set([...execSync(`ss -ltnpH "sport = :${port}"`, { encoding: 'utf8' }).matchAll(/pid=(\d+)/g)].map(m => m[1]))];
        const out = execSync('netstat -ano -p tcp', { encoding: 'utf8' }) + execSync('netstat -ano -p tcpv6', { encoding: 'utf8' });
        return [...new Set(out.split('\n').filter(l => l.includes(`:${port} `) && l.includes('LISTENING')).map(l => l.trim().split(/\s+/).pop()))];
    } catch { return []; }
}

// Second copy of the swarm on the same machine: SWARM_PORT_OFFSET=20 moves every port.
export const PORT_OFFSET = Number(process.env.SWARM_PORT_OFFSET || 80); // the arena's own ports: game 56001, bots 8171+, board 3180

// Environment that runs a bot's clock `speed` times faster (see warp.mjs).
export const warpEnv = speed => speed > 1
    ? { WARP: String(speed), NODE_OPTIONS: `--import ${pathToFileURL(path.join(ROOT, 'swarm', 'warp.mjs')).href}` } : {};
