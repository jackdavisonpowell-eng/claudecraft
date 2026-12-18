// Team mode: several bots in one world, each in its own Mindcraft process.
// Teammate chat is queued, not answered, and shown in the bot's next self-prompt (no chat loops).
// Team notes are one shared file every bot sees and can append to with !teamNote.
import fs from 'fs';
import settings from './settings.js';

const MAX_INBOX = 10;
const MAX_NOTES_CHARS = 2000;

export const isTeammate = (name) => Array.isArray(settings.team) && settings.team.includes(name);

export function queueTeamMessage(agent, from, message) {
    agent.team_inbox = agent.team_inbox || [];
    agent.team_inbox.push(`${from}: ${message}`);
    if (agent.team_inbox.length > MAX_INBOX) agent.team_inbox.shift();
}

export function readTeamNotes() {
    if (!settings.team_notes_file) return '';
    try {
        const notes = fs.readFileSync(settings.team_notes_file, 'utf8');
        return notes.length > MAX_NOTES_CHARS ? '...' + notes.slice(-MAX_NOTES_CHARS) : notes;
    } catch {
        return '';
    }
}

// one line written by swarm/watchdog.mjs from the server's advancement files: what the team has done and what is next
export function readTeamStatus() {
    if (!settings.team_status_file) return '';
    try { return fs.readFileSync(settings.team_status_file, 'utf8').trim(); } catch { return ''; }
}

export function addTeamNote(name, note) {
    if (!settings.team_notes_file) return 'Team notes are not enabled.';
    fs.appendFileSync(settings.team_notes_file, `- ${name}: ${note.replace(/\s+/g, ' ').trim()}\n`);
    return 'Added to team notes.';
}

// Extra text for the self-prompt: shared notes plus teammate chat since the last step (then cleared).
export function teamContext(agent) {
    if (!Array.isArray(settings.team)) return '';
    const teammates = settings.team.filter(n => n !== agent.name).join(', ');
    let text = '';
    // a fixed role, re-sent every step so it survives death and memory summaries (five clones otherwise act as a herd)
    if (settings.role_text) text += `\nYOUR ROLE: ${settings.role_text} Stick to your role; teammates cover the rest.`;
    if (settings.team_roster) text += `\nTEAM ROLES: ${settings.team_roster}.`;
    text += `\nYour teammates in this world: ${teammates}. Share one chest at base, ` +
        `use !teamNote for coordinates and lessons everyone should know, and !teamSay only for things a teammate must act on.`;
    const status = readTeamStatus();
    if (status) text += `\nTEAM PROGRESS: ${status}`;
    const notes = readTeamNotes();
    text += notes ? `\nTEAM NOTES:\n${notes}` : '\nTEAM NOTES: (none yet)';
    if (agent.team_inbox?.length) {
        text += `\nTEAM CHAT since your last step:\n${agent.team_inbox.join('\n')}`;
        agent.team_inbox = [];
    }
    return text;
}
