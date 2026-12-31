// Characters of a text that may not be there: the end of a text, defaults and typeof.
class Reader {
	private at = 0;
	constructor(private readonly text: string) {}
	peek(ahead = 0): string | undefined {
		return this.text[this.at + ahead];
	}
	take(): string | undefined {
		const c = this.text[this.at];
		if (c !== undefined) this.at++;
		return c;
	}
}
function words(text: string): string[] {
	const out: string[] = [];
	let word = '';
	for (let i = 0; ; i++) {
		const c = text[i];
		if (c === undefined || c === ' ') {
			if (word) out.push(word);
			word = '';
			if (c === undefined) break;
		} else word += c;
	}
	return out;
}
export function main(): void {
	const s = 'abc';
	console.log(
		s[1] ?? 'none',
		s[5] ?? 'none',
		s[-1] === undefined,
		s[3] === undefined,
		s[2] === undefined,
	);
	console.log(typeof s[0], typeof s[9], s[0] === 'a', s[9] === 'a', s[9] !== 'b');
	const r = new Reader('xy');
	for (let c = r.take(); c !== undefined; c = r.take())
		console.log(c, r.peek() ?? 'end', r.peek(5));
	console.log(words('one two  three'), words(''));
	const first = ''[0];
	console.log(first === undefined ? 'empty' : first, !s[7], s[1] ? 'yes' : 'no');
	let i = 0;
	while (s[i] !== undefined) i++;
	console.log(i);
	const last = s[s.length - 1];
	console.log(last === 'c', last);
}
