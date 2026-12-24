// The position of a match, with VBScript.RegExp.
interface Hit { at: number; word: string }
function hits(text: string): Hit[] {
	const out: Hit[] = [];
	for (const m of text.matchAll(/[a-z]+/gi)) out.push({ at: m.index, word: m[0] });
	return out;
}
export function main(): void {
	const m = /(\w+)-(\d+)?/.exec('see ab-12');
	if (m) console.log(m.index, m.input, m[1], m[2], m.length);
	for (const h of hits('one two  Three')) console.log(h.at, h.word);
	const none = 'abc'.match(/z/);
	console.log(none === null, 'abc'.match(/c/)?.index ?? -1, none?.index ?? -1);
	const found = 'k=v'.match(/(\w)=(\w)(!)?/)!;
	const [, key, value, bang] = found;
	console.log(key, value, bang === undefined, found.slice(1, 3).join('+'), [...found].length);
	console.log('a.b'.replace(/./, '$_$+$$'), 'x\u2028y'.match(/x.y/) === null, 'a\u00a0b'.split(/\s/).length);
	console.log('a-b-c'.split(/-/, 2).join(), /a.c/ instanceof RegExp);
	let at = 0;
	const words = /\w+/g;
	const text = 'to be or';
	let w: RegExpExecArray | null;
	while ((w = words.exec(text)) !== null) at += w.index;
	console.log(at);
}
