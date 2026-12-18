// Names, trades, stories and lines for the people of a town: one question to a cheap model, and plain words if it has no answer.
import { LiveClaude } from '../../models/claude_live.js';

export const LOOKS = ['none', 'armorer', 'butcher', 'cartographer', 'cleric', 'farmer', 'fisherman', 'fletcher', 'leatherworker', 'librarian', 'mason', 'nitwit', 'shepherd', 'toolsmith', 'weaponsmith'];
const FIRST = 'Ada Bram Cora Dorn Elin Finn Greta Hale Ines Jory Kaya Lorn Mara Nils Oda Perrin Quill Runa Sten Tilda Ulf Vera Wren Yara Zeno Anselm Bettina Caspar Dagny Emil'.split(' '), LAST = 'Ashdown Birch Copperfield Dray Elmwood Fenn Garrow Hollis Ives Juniper Kettle Larkin Moss Nettle Orrin Pike Quarry Reed Sorrel Thatcher Underhill Vale Wicker Yarrow'.split(' ');
const clean = (t, n) => String(t ?? '').replace(/\s*[—–]\s*/g, ', ').replace(/[\u0000-\u001f]+/g, ' ').replace(/[^\x20-ɏ‘-”…]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);

const plain = (p, i) => {
    const house = p.house.name, at = p.stall ? 'my stall on the square' : p.at ? p.at.name : house, kid = p.role === 'child', job = kid ? 'child' : p.role === 'watch' ? 'night watch' : p.role === 'vendor' ? 'market trader' : p.role === 'keeper' ? 'innkeeper' : p.role === 'guest' ? 'traveller' : p.at ? 'clerk' : 'craftsman';
    return { name: `${FIRST[i % FIRST.length]} ${LAST[(p.house.id * 7) % LAST.length]}`, job, look: { vendor: 'farmer', keeper: 'butcher', watch: 'weaponsmith', staff: 'librarian' }[p.role] || 'toolsmith', tool: null, hello: kid ? 'Hi! Are you new here?' : `Good day. I live at ${house}.`, work: kid ? 'We had lessons all morning.' : `I am at work. You find me at ${at}.`, free: 'A quiet moment does one good.', story: `I have lived at ${house} for as long as I can remember.`, gossip: 'Go and see the square, everybody passes by there.', small: { home: 'Home at last.', work: 'Back to work.', out: 'Nice to be outside.' }, sells: !p.trades ? [] : p.role === 'keeper' ? [['honey_bottle', 1], ['mushroom_stew', 1], ['bread', 1]] : [['bread', 1], ['apple', 1], ['carrot', 1]] };
};

export async function wordsFor(people, concept, { model = 'claude-haiku-5-5', isItem = () => true, log = () => {}, ask = null } = {}) {
    const said = new Map(), news = [], job = p => ({ child: 'a child: lessons in the morning, plays on the square in the afternoon', watch: 'night watch: walks the streets with a lantern from dusk to dawn, sleeps in the morning', vendor: `has a stall on the market square (${(p.stall?.thing || '').replace(/_/g, ' ')})`, keeper: `keeps ${p.house.name}`, guest: `a traveller with a room at ${p.house.name}, spends the days looking around in town`, staff: `works at ${p.at?.name}: ${String(p.at?.what || '').slice(0, 110)}`, home: 'works at home, in the trade of the house' })[p.role];
    const system = `You invent the people who live in a town in Minecraft. They are real characters: small worries, opinions, humor, ties to each other. They talk like people, short and plain, in the spirit of the place, never like a brochure, never about Minecraft or a game. You answer with one JSON object and nothing else. No dashes as punctuation.`;
    const list = some => some.map(p => `${p.id} | house ${p.house.id} "${p.house.name}": ${String(p.house.what).slice(0, 130)} | ${job(p)}${p.trades ? ' (SELLS THINGS)' : ''}`).join('\n');
    const ask1 = some => `The town: ${concept.name}. ${concept.style}\n\nWho lives there: number | home | what they do all day. People with the same house number live together: family, or a lodger, as it fits.\n${list(some)}\n\nAnswer: {"news":["12 short rumors or remarks anybody in town could make on the street, each under 70 characters, about this place, its people and buildings"],"people":[[number,"first and last name","trade in one to four words","look","item they hold at work","hello: who they are, under 110 characters","said while at work, under 110","said when off work, under 110","their story as they tell it themselves (I, my): one or two sentences with a secret, a loss, a pride or a hope, under 220","gossip about another person from this list, by name, or about a building, under 140","muttered at home, under 45","muttered at work, under 45","muttered in the street, under 45",[["item",price],["item",price],["item",price]]], ...one array per person, every number once]}\n"look" is one of ${LOOKS.slice(1).join(', ')}. Items are Minecraft item ids without a prefix, like book, shears, glass_bottle. The last list is what they sell, with a price in emeralds from 1 to 12: only for those marked SELLS THINGS, for everybody else []. Family members share a last name and know each other.`;
    const mind = ask ? null : new LiveClaude({ model, system, effort: 'low', patience: 360000 }), say = ask || (t => mind.ask(t));
    const take = raw => {
        let j;
        try { j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)); } catch { j = { people: [...raw.matchAll(/\[\s*\d+\s*,\s*"(?:[^"\\]|\\.)*"(?:\s*,\s*"(?:[^"\\]|\\.)*"){10,11}\s*,\s*\[(?:\s*\[[^\]]*\]\s*,?)*\s*\]\s*\]/g)].flatMap(m => { try { return [JSON.parse(m[0])]; } catch { return []; } }) }; } // one bad comma does not cost the whole town
        for (const t of j.news || []) if (news.length < 16 && clean(t, 80)) news.push(clean(t, 80));
        for (const a of j.people || []) {
            const [id, name, trade, look, tool, hello, work, free, story, gossip, home, atWork, out, sells] = a, p = people.find(x => x.id === Number(id));
            if (!p || said.has(p.id) || !clean(name, 32) || !hello || !story) continue;
            const item = t => { const b = String(t || '').replace(/^minecraft:/, '').toLowerCase().replace(/ /g, '_'); return isItem(b) ? b : null; }, base = plain(p, p.id), or = (t, n, b) => clean(t, n) || b;
            const wares = (Array.isArray(sells) ? sells : []).map(([i, n]) => [item(i), Math.max(1, Math.min(32, Math.round(n) || 1))]).filter(w => w[0]).slice(0, 5);
            said.set(p.id, { name: clean(name, 32), job: or(trade, 34, base.job).toLowerCase(), look: LOOKS.includes(look) ? look : base.look, tool: item(tool), hello: or(hello, 150, base.hello), work: or(work, 150, base.work), free: or(free, 150, base.free), story: or(story, 300, base.story), gossip: or(gossip, 190, base.gossip), small: { home: or(home, 60, base.small.home), work: or(atWork, 60, base.small.work), out: or(out, 60, base.small.out) }, sells: p.trades ? (wares.length ? wares : base.sells) : [] });
        }
    };
    for (let t = 0; t < 3 && said.size < people.length; t++) {
        const open = people.filter(p => !said.has(p.id));
        try { take(await say(ask1(open))); } catch (err) { log(`no words: ${err.message}`); }
        log(`${said.size} of ${people.length} people have a name and a story`);
    }
    mind?.close();
    const names = new Set(); // everybody has a name of his own
    return { news, words: people.map((p, i) => { const w = said.get(p.id) || plain(p, i); while (names.has(w.name)) w.name = `${w.name.replace(/ the .*$/, '')} the ${['Younger', 'Elder', 'Third'][names.size % 3]}`; names.add(w.name); return w; }), invented: said.size };
}
