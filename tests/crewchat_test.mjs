import { cityOrder, growOrder, improveOrder, meant } from '../mindcraft/src/agent/crewchat.js';
const crew = ['scout', ...Array.from({ length: 10 }, (_, i) => `scout${i + 1}`)], who = m => crew.filter(n => meant(n, m, crew)).join(' ');
const all = crew.join(' ');
let bad = 0;
for (const [m, want] of [['build me a house', 'scout'], ['scout build a garden', 'scout'], ['scout3 build a bank', 'scout3'], ['scout10 come here', 'scout10'], ['scout 3 build a bank', 'scout3'], ['Scouts 1, 2 and 7 build towers', 'scout1 scout2 scout7'], ['scouts 2-5 build houses', 'scout2 scout3 scout4 scout5'],
    ['scouts 8 to 10 build a wall', 'scout8 scout9 scout10'], ['scout1 and scout2 build a bridge', 'scout1 scout2'], ['everyone build a different quartz building', all], ['scouts come to me', all], ['you guys build a street', all], ['scout 4 build 3 houses', 'scout4'], ['scout1 build 10 lamps', 'scout1'], ['scout build 3 towers', 'scout'], ['scout 12 hello', 'scout']]) {
    const got = who(m); if (got !== want) { bad++; console.log('FAIL', m, '|', got); } else console.log('PASS', m, '|', got === all ? 'all 11' : got);
}
for (const [m, want] of [["everybody, let's build a city", 'city'], ['today we are going to build a massive futuristic city... you are standing in the capital building, this is the center, go BUILD!!', 'city'], ['build me a futuristic, rich capitol city, quartz, expensive colony', 'city'], ['scouts make a small village', 'village'],
    ['build a garden around our capital building', null], ['build a bank in the city', null], ['scout3 build a city', null], ['build a city hall', null], ['build a wall around the city', null], ['scout improve the capitol', null], ['make the city bigger', null], ['scout 4 build a village', null]]) {
    const got = cityOrder(m, crew); if (got !== want || (want && who(m) !== 'scout')) { bad++; console.log('FAIL city', m, '|', got, '|', who(m)); } else console.log('PASS city', m, '|', got);
}
for (const [m, want] of [['expand', true], ['expand!', true], ['ok now expand the city', true], ['everybody expand', true], ['scouts, expand it', true], ['make the city bigger', true], ['add a stadium to the city', true], ['expand with a stadium and a park', true], ['scout3 expand your tower', false], ['scout expand the kitchen', false], ['build a city', false], ['add a window', false], ['make the tower bigger', false], ['hello everybody', false]]) {
    const got = growOrder(m, crew); if (got !== want || (want && who(m) !== 'scout')) { bad++; console.log('FAIL grow', m, '|', got, '|', who(m)); } else console.log('PASS grow', m, '|', got);
}
for (const [m, want] of [['improve the city', ''], ['everybody, improve the city!', ''], ['improve', ''], ['scouts polish everything', ''], ['improve the bank, more gold', 'bank'], ['polish the train station with more glass', 'train station'], ['scout improve the capitol', 'capitol'], ['nvm undo that', 'UNDO'], ['undo', 'UNDO'], ['improve the greenhouse dome and make it taller', 'greenhouse dome'], ['scout3 improve your tower', null], ['build a city', null], ['expand', null], ['hello everybody', null], ['undo the door', null]]) {
    const r = improveOrder(m, crew), got = r ? (r.undo ? 'UNDO' : r.target) : null; if (got !== want || (want !== null && who(m) !== 'scout')) { bad++; console.log('FAIL improve', m, '|', got, '|', who(m)); } else console.log('PASS improve', m, '|', got);
}
process.exit(bad ? 1 : 0);
