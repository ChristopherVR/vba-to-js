import * as t from './text';
import { wrap, words } from './text';
export function main(): void {
	const s = "The quick brown fox jumps over the lazy dog; the dog doesn't mind.";
	const counts = Object.entries(
		words(s).reduce<Record<string, number>>((m, w) => {
			m[w] = (m[w] ?? 0) + 1;
			return m;
		}, {}),
	)
		.sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
		.slice(0, 3);
	console.log(
		counts,
		t.title('hello big world'),
		t.camel('max-item_count now'),
		t.kebab('maxItemCount Now'),
	);
	console.log(
		wrap(s, 20)
			.map((l, i) => `${i + 1}: ${l}`)
			.join('\n'),
	);
	console.log(
		t.truncate(s, 12),
		t.truncate('ab', 5),
		t.distance('kitten', 'sitting'),
		t.distance('', 'abc'),
	);
	console.log(
		t.table([
			['name', 'qty', 'note'],
			['apple', 12, 'red'],
			['fig', 3, ''],
		]),
	);
	console.log(t.highlight('a+b and A+B (x)', 'a+b', '(x)'), t.slug('  Crème Brûlée: 2 Ways! '));
	console.log(
		[...'hello'].reverse().join(''),
		'a,b,,c'.split(',').filter(Boolean),
		'x'.codePointAt(0),
		String.fromCharCode(72, 105),
		'abc'.at(-1),
		'a-b-c'.replaceAll('-', '+'),
		'abcabc'.lastIndexOf('b'),
		' x '.trim().length,
	);
	const m = /(?<year>\d{4})-(?<month>\d\d)/.exec('on 2024-03-09');
	console.log(m?.groups?.year, m?.groups?.['month'], m?.index, /z/.exec('abc'));
	for (const x of 'k1=v1;k2=v2'.matchAll(/(\w+)=(\w+)/g)) console.log(x[1], x[2], x.index);
}
