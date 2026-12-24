// Regular expressions with TypeScript's own rules: lastIndex, sticky, lookbehind, Unicode, named groups.
const TOK = /\s*(?:(\d+)|(.))/g;
const G = /a(\d)/g;
function tokens(s: string): string[] {
	const out: string[] = [];
	let m: RegExpExecArray | null;
	TOK.lastIndex = 0;
	while ((m = TOK.exec(s))) out.push(m[1] ?? m[2]!);
	return out;
}
export function main(): void {
	classes();
	console.log(tokens('12 + 34*x').join('|'));
	console.log(G.test('a1a2'), G.lastIndex, G.test('a1a2'), G.lastIndex, G.test('a1a2'), G.lastIndex);
	const m = /b(c)?/.exec('abd')!;
	console.log(m.index, m.input, m.length, m[1] === undefined, `${m[1]}`);
	const y = /foo/y;
	y.lastIndex = 3;
	console.log(y.test('barfoo'), y.lastIndex, y.test('barfoo'), y.lastIndex);
	console.log('price $42 £7'.match(/(?<=[$£])\d+/g)!.join(), 'a1b2'.replace(/(?<!a)\d/g, '#'));
	console.log(/^\p{ASCII_Hex_Digit}+$/u.test('0fA'), 'x😀y'.replace(/\u{1F600}/u, ':)'), 'a😀b'.match(/./gu)!.length);
	console.log('2026-12'.replace(/(?<y>\d+)-(?<m>\d+)/, '$<m>/$<y>'), /(?<q>['"]).*?\k<q>/.exec(`say "it's"`)![0]);
	for (const k of 'k1=v1;k2=v2'.matchAll(/(?<k>\w+)=(?<v>\w+)/g)) console.log(k.index, k.groups!.k, k.groups!['v']);
	const d = /(b)(x)?/d.exec('abc')!;
	console.log(d.indices![0]!.join(), d.indices![1]![1], d.indices![2] === undefined);
	console.log('aBc'.split(/(?=[A-Z])/).join(), 'a1b2c3'.split(/\d/, 2).join(), new RegExp('[\\w--[a-z]]', 'v').test('a'), new RegExp('[\\w--[a-z]]', 'v').test('A'));
	const r = new RegExp('a.c', 'gis');
	console.log(r.flags, r.source, String(r), r.dotAll, r.global, r instanceof RegExp);
	const [all, ...rest] = /(\d)(\d)/.exec('x12')!;
	console.log(all, rest.join(), [.../(\d)(\d)/.exec('34')!].length);
	console.log('aaa'.replace(/a/g, (_x, at) => String(at)));
}

class Lexer {
	private re = /(\d+)|([a-z]+)|(\S)/y;
	pos = 0;
	constructor(private text: string, private skip: RegExp = /\s+/y) {}
	next(): string | null {
		this.skip.lastIndex = this.pos;
		if (this.skip.test(this.text)) this.pos = this.skip.lastIndex;
		this.re.lastIndex = this.pos;
		const m = this.re.exec(this.text);
		if (!m) return null;
		this.pos = this.re.lastIndex;
		if (m[1] !== undefined) return 'num ' + m[1];
		if (m[2]) return `id ${m[2]}`;
		return 'op ' + m[3];
	}
}
function each(re: RegExp, s: string): number[] {
	const at: number[] = [];
	let m;
	while ((m = re.exec(s)) !== null) { at.push(m.index); if (m[0] === '') re.lastIndex++; }
	return at;
}
export function classes(): void {
	const l = new Lexer('foo = 12+ b');
	for (let t = l.next(); t !== null; t = l.next()) console.log(t);
	console.log(each(/a|$/g, 'banana').join(), each(/(?:)/g, 'ab').join());
	const parts = /(\w+)@(\w+)(\.com)?/.exec('me@home');
	if (parts) {
		const [whole, user, host, tld] = parts;
		console.log(whole, user, host, tld, tld === undefined, parts.slice(1, 3).join('+'), parts.map((p) => p?.length ?? 0).join());
		const { index, input } = parts;
		console.log(index, input, JSON.stringify(parts));
	}
	const g = 'x1y22'.match(/\d+/g);
	console.log(g?.length, g![1], 'none'.match(/\d/g) === null, ('q'.match(/z/) || []).length);
	const all = [...'a1b2'.matchAll(/([a-z])(\d)/g)];
	console.log(all.length, all.map((m) => m[2]! + m[1]! + m.index).join());
	const { groups } = /(?<a>x)(?<b>y)?/.exec('xx')!;
	console.log(groups!.a, groups!.b === undefined, Object.keys(groups!).join());
}
