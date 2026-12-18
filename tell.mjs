// Send a chat message to a bot through its MindServer: node tell.mjs "get 10 logs" [agent] [mindserver port]
import { createRequire } from 'module';
const require = createRequire(new URL('./mindcraft/package.json', import.meta.url));
const { io } = require('socket.io-client');
const [message, agent = 'autogod', port = '8080'] = process.argv.slice(2);
const socket = io(`http://localhost:${port}`);
socket.on('connect', () => {
    socket.emit('send-message', agent, { from: 'admin', message });
    setTimeout(() => process.exit(0), 500);
});
