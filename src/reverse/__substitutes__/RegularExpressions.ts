// Regular expressions, and the string methods that take one.
const WORD = /[a-z]+/gi;
const DATE = /(?<year>\d{4})-(?<month>\d\d)/;
class Finder {
	constructor(private readonly re: RegExp) {}
	has(s: string): boolean {
		return this.re.test(s);
	}
}
function first(s: string): RegExpMatchArray | null {
	return s.match(/(\w)(\d)?/);
}
function upper(x: string): string {
	return x.toUpperCase();
}
export function main(): void {
	const text = 'The quick 12 Brown fox-7';
	console.log(
		text.match(WORD)!.join('|'),
		/quick/.test(text),
		text.search(/\d/),
		text.search(/zzz/),
	);
	const d = DATE.exec('on 2026-12-24');
	if (d) console.log(d[0], d[1], d.groups!.year, d.groups!['month'], d.length);
	console.log(DATE.exec('none') === null, 'none'.match(/x/) === null);
	console.log(
		text.replace(/o/g, '0'),
		text.replace(/(\w+) (\w+)/, '$2 $1'),
		text.replaceAll('q', '$'),
	);
	console.log(text.replace(/[a-z]+/g, (m) => m.toUpperCase()));
	console.log('a1b2'.replace(/([a-z])(\d)/g, (_, l, n) => n + l));
	console.log(
		'a.b.c'.replace('.', () => '-'),
		'a.b.c'.replaceAll('.', () => '+'),
	);
	console.log(
		'abc'.replace(/b/, (m, at) => m + at),
		'xyz'.replace(/y/, upper),
	);
	console.log(
		'a, b;c'.split(/[,;]\s*/).join('|'),
		'abc'.split(/(?:)/).join('|'),
		'a1b2c'.split(/(\d)/).length,
	);
	for (const m of 'k1=v1;k2=v2'.matchAll(/(\w+)=(\w+)/g)) console.log(m[1], m[2]);
	const re = /(\d)(\w)/g;
	let m: RegExpExecArray | null;
	const s = '1a2b';
	while ((m = re.exec(s)) !== null) console.log(m[0], m[2]);
	const f = first('q');
	console.log(f![1], f![2] === undefined);
	console.log(
		new Finder(/^a.c$/i).has('ABC'),
		new Finder(/a.c/s).has('a\nc'),
		new RegExp('b+').test('abb'),
	);
	const dyn = new RegExp('x' + 'y', 'gi');
	console.log('XYxy'.replace(dyn, '.'), dyn.source, dyn.global);
	const [, y, mo] = '2025-01'.match(DATE) ?? [];
	console.log(y, mo);
	console.log('a/b'.replace(/\//g, '-'), 'tel: 5'.replace(/\D/g, ''));
}
