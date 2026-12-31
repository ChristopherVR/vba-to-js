// Cells of several kinds in a table: sorted, filtered by an object or a function, and grouped.
type Cell = string | number | boolean | null;
type Row = Record<string, Cell>;
type Dir = 'asc' | 'desc';
const parse = (s: string): Cell =>
	s === ''
		? null
		: s === 'true' || s === 'false'
			? s === 'true'
			: /^-?\d+(\.\d+)?$/.test(s)
				? Number(s)
				: s;
const read = (text: string): Row[] => {
	const [head, ...lines] = text
		.trim()
		.split(/\r?\n/)
		.map((l) => l.split(',').map((c) => c.trim()));
	return lines.map((l) => Object.fromEntries(head!.map((h, i) => [h, parse(l[i] ?? '')])));
};
const compare = (a: Cell, b: Cell): number => {
	if (a === b) return 0;
	if (a === null) return 1;
	if (b === null) return -1;
	if (typeof a === 'number' && typeof b === 'number') return a - b;
	return String(a).localeCompare(String(b));
};
const by =
	(...keys: [string, Dir?][]) =>
	(a: Row, b: Row): number => {
		for (const [k, d = 'asc'] of keys) {
			const c = compare(a[k]!, b[k]!);
			if (c !== 0) return d === 'asc' ? c : -c;
		}
		return 0;
	};
class Table {
	constructor(readonly rows: readonly Row[]) {}
	static of(t: string): Table {
		return new Table(read(t));
	}
	where(p: Partial<Row> | ((r: Row) => boolean)): Table {
		return new Table(
			this.rows.filter(
				typeof p === 'function' ? p : (r) => Object.entries(p).every(([k, v]) => r[k] === v),
			),
		);
	}
	sort(...k: [string, Dir?][]): Table {
		return new Table([...this.rows].sort(by(...k)));
	}
	sum(c: string): number {
		return this.rows.reduce((t, r) => {
			const v = r[c];
			return typeof v === 'number' ? t + v : t;
		}, 0);
	}
	group(c: string): Map<Cell, Table> {
		const m = new Map<Cell, Row[]>();
		for (const r of this.rows) {
			const k = r[c] ?? null;
			const l = m.get(k);
			if (l) l.push(r);
			else m.set(k, [r]);
		}
		return new Map([...m].map(([k, v]) => [k, new Table(v)] as const));
	}
	col(c: string): Cell[] {
		return this.rows.map((r) => r[c] ?? null);
	}
}
export function main(): void {
	const t = Table.of(
		'name, qty, price, ok\nnut, 5, 0.5, true\nbolt, , 2, false\nnut, 12, 0.45, true\n007, 5, 1,\ngear, 1, 30, true\n',
	);
	console.log(t.rows.length, t.col('name'), t.col('qty'), t.col('ok'));
	console.log(
		t.sort(['qty', 'desc'], ['name']).col('name').join(' '),
		'|',
		t.sort(['name'], ['price', 'desc']).col('price').join(' '),
	);
	console.log(
		t.where({ qty: 5 }).col('name'),
		t.where({ ok: true }).rows.length,
		t.where({ ok: null }).rows.length,
		t.where((r) => r.qty !== null && Number(r.qty) > 4).rows.length,
		t.where({ name: '5' }).rows.length,
	);
	for (const [k, g] of t.group('name'))
		console.log(String(k).padEnd(5), g.rows.length, g.sum('qty'), g.sum('price').toFixed(2));
	console.log([...t.group('ok').keys()], t.sum('name'));
}
