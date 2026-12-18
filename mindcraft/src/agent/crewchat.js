// Eleven scouts and one player in the same chat: who is meant? "scout3 ...", "scout 3 and 5 ...", "scouts 2-6 ...", "everyone ...".
// Nobody named: the first of the crew answers, or eleven would.

// "improve the city" -> { target: '' }, "polish the bank, more gold" -> { target: 'bank' }, "undo that" -> { undo: true }
export function improveOrder(message, crew) {
    const text = message.toLowerCase().replace(/[!?]+/g, ' ').replace(/\s+/g, ' ').trim(), stem = crew[0].toLowerCase().replace(/\d+$/, ''), lead = `(?:(?:ok|okay|now|hey|please|pls|and|so|yo|nvm|no|${stem}s?|everybody|everyone|guys|you guys|let'?s|lets|can you|go|,) ?)*`;
    if (new RegExp(`${stem}s?\\s*#?\\d`).test(text)) return null;
    if (new RegExp(`^${lead}(?:undo|take (?:it|that) back|put it back)(?: (?:it|that|this|the last (?:one|change|improvement)|please|the improvement))*$`).test(text)) return { undo: true, target: '' };
    const m = text.match(new RegExp(`^${lead}(?:improve|polish|upgrade|touch up|fix up|clean up)\\b ?(.*)$`));
    if (!m) return null;
    const more = /\b(?:and|then|,) ?(?:then |also )?(?:expand|extend|enlarge|make it bigger)\b/.test(m[1]); // both in one breath: first the one, then the other
    const target = m[1].replace(/,? ?(?:\band\b|\bthen\b)? ?(?:then |also )?\b(?:expand|extend|enlarge|make it bigger)\b.*$/, '').split(/,| with | by | and (?:make|add|give)\b| so | to (?:be|look)\b/)[0].replace(/\b(?:the|our|my|this|that|a|whole|entire|all|of|it|everything|city|town|village|capital city|please|now|buildings|streets?|up)\b/g, ' ').replace(/\s+/g, ' ').trim();
    return more ? { target, more } : { target };
}

// "expand", "make the city bigger", "add a stadium to the city": more of the city that stands
export function growOrder(message, crew) {
    const text = message.toLowerCase().replace(/[.,!?]+/g, ' ').replace(/\s+/g, ' ').trim(), stem = crew[0].toLowerCase().replace(/\d+$/, ''), place = '(?:city|town|village|capital)';
    if (new RegExp(`${stem}s?\\s*#?\\d`).test(text)) return false;
    return new RegExp(`^(?:(?:ok|okay|now|hey|please|pls|and|so|yo|${stem}s?|everybody|everyone|guys|you guys|let'?s|lets|can you|go) )*(?:expand|extend|enlarge)(?:$| (?:it|more|again|please|now|this|that|the ${place}|our ${place}|my ${place}|${place}|with|and)\\b)`).test(text)
        || new RegExp(`\\b(?:expand|extend|enlarge|grow) (?:the|our|my|this) ${place}\\b`).test(text) || new RegExp(`\\bmake (?:the|our|my|this) ${place} (?:\\w+ )?(?:bigger|larger)\\b`).test(text)
        || new RegExp(`\\badd .{3,80} to (?:the|our|my|this) ${place}\\b`).test(text);
}

// "everybody, let's build a huge futuristic city": a job for all of them together, unless one is named. -> 'city', 'village' or null
export function cityOrder(message, crew) {
    const text = message.toLowerCase(), stem = crew[0].toLowerCase().replace(/\d+$/, '');
    if (new RegExp(`${stem}s?\\s*#?\\d`).test(text)) return null;
    const m = text.match(/\b(?:build|building|make|create|start|design|construct)\b((?:(?!\b(?:in|near|for|around|outside|inside|next to|of|into|from)\b).){0,90}?)\b(city|metropolis|capital|town|village)\b(?! (?:hall|house|gate|wall|center|centre|square|building|garden|park))/);
    return !m || /\b(?:the|this|that|our|my)\b/.test(m[1]) ? null : /village|town/.test(m[2]) ? 'village' : 'city';
}

export function calledByNumber(name, message, crew) {
    const stem = crew[0].replace(/\d+$/, '');
    return new RegExp(`${stem}s?\\s*#?\\d`, 'i').test(message) && meant(name, message, crew);
}

export function meant(name, message, crew) {
    const text = message.toLowerCase(), me = name.toLowerCase(), names = crew.map(n => n.toLowerCase());
    if (cityOrder(message, crew) || growOrder(message, crew) || improveOrder(message, crew)) return me === names[0]; // one plans, the others come and help by themselves
    const called = new Set(names.filter(n => new RegExp(`(^|[^a-z0-9_])${n}(?![a-z0-9_])`).test(text)));
    const stem = names[0].replace(/\d+$/, '');
    // numbers right behind the word: "scout 3", "scouts 1, 2 and 7", "scouts 2-6", "scouts 2 to 6"
    for (const m of text.matchAll(new RegExp(`(?:^|[^a-z0-9_])${stem}s?\\s*((?:#?\\d+(?![a-z0-9])(?:\\s*(?:,|&|and|to|through|-)\\s*)*)+)`, 'g'))) {
        called.delete(stem); // the number says which one
        for (const r of m[1].matchAll(/(\d+)\s*(?:-|to|through)\s*#?(\d+)/g)) for (let i = +r[1]; i <= +r[2] && i < 100; i++) called.add(`${stem}${i}`);
        for (const d of m[1].matchAll(/\d+/g)) called.add(`${stem}${d[0]}`);
    }
    if ([...called].some(n => names.includes(n))) return called.has(me);
    if (new RegExp(`(^|[^a-z])(everyone|everybody|all of you|all of yall|you all|y'?all|you guys|guys|${stem}s|the crew)(?![a-z])`).test(text)) return true;
    return me === names[0];
}
