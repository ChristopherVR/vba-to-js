// Texts in the order of a language: localeCompare with its options, and Intl.Collator.
const words = [
	'a',
	'B',
	'b',
	'A',
	'é',
	'e',
	'ß',
	'ss',
	'SS',
	'a b',
	'a-b',
	'ab',
	'_a',
	'1',
	'10',
	'2',
	'02',
	'Z',
	'z',
	'ä',
	'Ä',
	'a1',
	'a10',
	'a2',
	'a01',
	'-1',
	'résumé',
	'resume',
	'Resume',
	'co-op',
	'coop',
	'CO-OP',
	'æ',
	'ae',
	'Æ',
	'ø',
	'o',
	'ó',
	'Ø',
	'ł',
	'l',
	'Łódź',
	'lodz',
	'đ',
	'd',
	'þ',
	'y',
	'zz',
	'ŋ',
	'n',
	'ñ',
	'na',
	'œ',
	'oe',
	'ı',
	'i',
	'Α',
	'α',
	'ω',
	'Ω',
	'й',
	'и',
	'Й',
	'ё',
	'е',
	'ж',
	'中',
	'文',
	'?',
	'!',
	'.',
	',',
	'$',
	'€',
	'%',
	'(',
	')',
	'"',
	'a\tb',
	'á b',
	'a c',
	'áa',
	'aá',
	'1.5',
	'1.10',
	'x²',
	'file 9',
	'file 10',
	'File 9',
	'v1.2.10',
	'v1.2.9',
	'naïve',
	'naive',
	'ç',
	'c',
	'cz',
];
function row(o: string, f: (a: string, b: string) => number): void {
	for (let i = 0; i < words.length; i++)
		console.log(
			o,
			i,
			words
				.map((w) => {
					const c = f(words[i]!, w);
					return c < 0 ? '<' : c > 0 ? '>' : '=';
				})
				.join(''),
		);
}
function pairs(): void {
	row('plain', (a, b) => a.localeCompare(b));
	row('num', (a, b) => a.localeCompare(b, undefined, { numeric: true }));
	row('base', (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
	row('acc', (a, b) => a.localeCompare(b, 'en', { sensitivity: 'accent' }));
	row('up', (a, b) => a.localeCompare(b, 'en', { caseFirst: 'upper' }));
}

const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
function collators(): void {
	const xs = ['b10', 'B9', 'a', 'C1'];
	xs.sort(byName.compare);
	console.log(xs.join());
	console.log(['x', 'X', 'é'].sort(new Intl.Collator().compare).join(), byName.compare('a', 'A'));
	const rows = [
		{ n: 'b', k: 2 },
		{ n: 'A', k: 1 },
		{ n: 'a', k: 3 },
	];
	rows.sort((p, q) => byName.compare(p.n, q.n) || q.k - p.k);
	console.log(rows.map((r) => r.n + r.k).join());
}

export function main(): void {
	pairs();
	collators();
}
