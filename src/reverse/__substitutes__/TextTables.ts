// Tables of numbers and texts, templates and wrapped lines.
interface Column<T> {
	title: string;
	get: (row: T) => string | number;
	align?: 'left' | 'right';
	width?: number;
}
function table<T>(rows: readonly T[], cols: readonly Column<T>[]): string {
	const cells = rows.map((r) =>
		cols.map((c) => {
			const v = c.get(r);
			return typeof v === 'number'
				? v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
				: v;
		}),
	);
	const w = cols.map(
		(c, i) => c.width ?? Math.max(c.title.length, ...cells.map((r) => r[i]!.length)),
	);
	const line = (xs: string[]) =>
		xs
			.map((x, i) => (cols[i]!.align === 'right' ? x.padStart(w[i]!) : x.padEnd(w[i]!)))
			.join(' | ')
			.trimEnd();
	return [
		line(cols.map((c) => c.title)),
		w.map((n) => '-'.repeat(n)).join('-+-'),
		...cells.map(line),
	].join('\n');
}
const render = (tpl: string, data: Record<string, unknown>): string =>
	tpl.replace(/\{\{\s*(\w+)(?:\|(\w+))?\s*\}\}/g, (all, key: string, filter?: string) => {
		if (!(key in data)) return all;
		const v = String(data[key]);
		return filter === 'upper' ? v.toUpperCase() : filter === 'len' ? String(v.length) : v;
	});
function wrap(text: string, max: number): string[] {
	const out: string[] = [];
	let cur = '';
	for (const word of text.split(/\s+/)) {
		if (cur && cur.length + 1 + word.length > max) {
			out.push(cur);
			cur = word;
		} else cur = cur ? `${cur} ${word}` : word;
	}
	if (cur) out.push(cur);
	return out;
}
function top(text: string, n: number) {
	const m = new Map<string, number>();
	for (const [w] of text.toLowerCase().matchAll(/[a-z']+/g)) m.set(w, (m.get(w) ?? 0) + 1);
	return [...m].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).slice(0, n);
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
	const rows = [
		{ n: 'Bolt', q: 1200, p: 0.05 },
		{ n: 'Washer', q: 15, p: 12.5 },
	];
	console.log(
		table(rows, [
			{ title: 'Name', get: (r) => r.n },
			{ title: 'Qty', get: (r) => String(r.q), align: 'right' },
			{ title: 'Total', get: (r) => r.q * r.p, align: 'right', width: 9 },
		]),
	);
	console.log(render('Hi {{ name|upper }}, {{n}} of {{x}} ({{name|len}})', { name: 'Ada', n: 3 }));
	console.log(
		wrap('the quick brown fox jumps over the lazy dog', 12),
		top("It's a dog, a cat; a dog isn't a cat", 3),
	);
	console.log(
		[4, 9, 14, 1994, 2027].map(roman).join(' '),
		'a-b_c d'
			.split(/[-_ ]/)
			.map((s, i) => (i ? s[0]!.toUpperCase() + s.slice(1) : s))
			.join(''),
	);
}
