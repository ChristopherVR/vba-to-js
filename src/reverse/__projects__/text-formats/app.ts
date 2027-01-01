// CSV, templates, and text formats.
const parseCsv = (t: string): string[][] => {
	const rows: string[][] = [[]];
	let cell = '',
		q = false;
	for (let i = 0; i < t.length; i++) {
		const ch = t[i];
		if (q) {
			if (ch === '"') {
				if (t[i + 1] === '"') {
					cell += '"';
					i++;
				} else q = false;
			} else cell += ch;
		} else if (ch === '"') q = true;
		else if (ch === ',') {
			rows.at(-1)!.push(cell);
			cell = '';
		} else if (ch === '\n') {
			rows.at(-1)!.push(cell);
			cell = '';
			rows.push([]);
		} else cell += ch;
	}
	rows.at(-1)!.push(cell);
	return rows;
};
const toObjects = <K extends string>([head, ...rows]: string[][]): Record<K, string>[] =>
	rows.map((r) => Object.fromEntries(head!.map((h, i) => [h, r[i] ?? ''])) as Record<K, string>);
const render = (tpl: string, data: Record<string, unknown>): string =>
	tpl
		.replace(/\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g, (_, k: string, body: string) =>
			(data[k] as Record<string, unknown>[]).map((d) => render(body, { ...data, ...d })).join(''),
		)
		.replace(/\{\{(\w+)(?:\|(\w+))?\}\}/g, (_, k: string, f?: string) => {
			const v = String(data[k] ?? '');
			return f === 'up' ? v.toUpperCase() : f === 'len' ? `${v.length}` : v;
		});
function tag(s: TemplateStringsArray, ...v: unknown[]): string {
	return s.reduce((a, x, i) => a + x + (i < v.length ? `<${v[i]}>` : ''), '');
}
const roman = (n: number): string =>
	(
		[
			[1000, 'M'],
			[900, 'CM'],
			[500, 'D'],
			[400, 'CD'],
			[100, 'C'],
			[90, 'XC'],
			[50, 'L'],
			[40, 'XL'],
			[10, 'X'],
			[9, 'IX'],
			[5, 'V'],
			[4, 'IV'],
			[1, 'I'],
		] as const
	).reduce((s, [v, r]) => {
		while (n >= v) {
			s += r;
			n -= v;
		}
		return s;
	}, '');
export function main(): void {
	const rows = parseCsv('name,note\nAnn,"a ""q"", b"\nBo,"two\nlines"\nCy');
	console.log(rows);
	const os = toObjects<'name' | 'note'>(rows);
	console.log(os[0], os[2]?.note === '');
	console.log(
		render('{{title|up}}:{{#items}} {{n}}({{n|len}})@{{title}}{{/items}}.', {
			title: 'list',
			items: [{ n: 'one' }, { n: 'three' }],
		}),
		tag`a${1}b${'x'}c`,
		[1994, 2027, 4].map(roman),
	);
}
