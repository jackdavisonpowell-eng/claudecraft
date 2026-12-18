import settings from '../settings.js';
import prismarineViewer from 'prismarine-viewer';
const mineflayerViewer = prismarineViewer.mineflayer;

export function addBrowserViewer(bot, count_id) {
    if (settings.render_bot_view)
        // swarm runs one main.js per bot, so count_id is 0 everywhere; viewer_port keeps them apart
        mineflayerViewer(bot, { port: settings.viewer_port ?? 3000+count_id, firstPerson: true, });
}