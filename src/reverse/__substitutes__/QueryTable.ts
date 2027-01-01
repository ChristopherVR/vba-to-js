// A query builder over rows: filters, sorting, joins and groups.
type Row = Record<string, string | number | boolean | null>;
type Pred = (r: Row) => boolean;
class Query {
	private preds: Pred[] = [];
	private keys: { col: string; dir: 1 | -1 }[] = [];
	private n = Infinity;
	private skipN = 0;
	private cols: string[] | null = null;
	constructor(private readonly rows: readonly Row[]) {}
	where(col: string, op: '=' | '<' | '>' | 'like' | 'in', v: unknown): this {
		const tests: Record<typeof op, Pred> = {
			'=': (r) => r[col] === v,
			'<': (r) => (r[col] as number) < (v as number),
			'>': (r) => (r[col] as number) > (v as number),
			like: (r) => new RegExp('^' + String(v).replace(/%/g, '.*') + '$', 'i').test(String(r[col])),
			in: (r) => (v as unknown[]).includes(r[col]),
		};
		this.preds.push(tests[op]);
		return this;
	}
	orderBy(...cols: string[]): this {
		this.keys = cols.map((c) =>
			c.startsWith('-') ? { col: c.slice(1), dir: -1 } : { col: c, dir: 1 },
		);
		return this;
	}
	limit(n: number, skip = 0): this {
		this.n = n;
		this.skipN = skip;
		return this;
	}
	select(...cols: string[]): this {
		this.cols = cols;
		return this;
	}
	join(other: readonly Row[], left: string, right: string, prefix = ''): Query {
		const index = new Map<unknown, Row[]>();
		for (const r of other) {
			const k = r[right];
			if (!index.has(k)) index.set(k, []);
			index.get(k)!.push(r);
		}
		return new Query(
			this.all().flatMap((l) =>
				(index.get(l[left]) ?? []).map((r) => ({
					...l,
					...Object.fromEntries(Object.entries(r).map(([k, v]) => [prefix + k, v])),
				})),
			),
		);
	}
	groupBy(col: string, aggs: Record<string, ['sum' | 'count' | 'max' | 'avg', string?]>): Row[] {
		const groups = new Map<string | number | boolean | null, Row[]>();
		for (const r of this.all()) {
			const k = r[col]!;
			groups.set(k, [...(groups.get(k) ?? []), r]);
		}
		return [...groups.entries()].map(([k, rs]) => {
			const out: Row = { [col]: k };
			for (const [name, [fn, c]] of Object.entries(aggs)) {
				const vs = c ? rs.map((r) => Number(r[c])) : [];
				out[name] =
					fn === 'count'
						? rs.length
						: fn === 'max'
							? Math.max(...vs)
							: fn === 'sum'
								? vs.reduce((a, b) => a + b, 0)
								: vs.reduce((a, b) => a + b, 0) / vs.length;
			}
			return out;
		});
	}
	all(): Row[] {
		let rs = this.rows.filter((r) => this.preds.every((p) => p(r)));
		if (this.keys.length)
			rs = rs.sort((a, b) => {
				for (const { col, dir } of this.keys) {
					const [x, y] = [a[col]!, b[col]!];
					if (x < y) return -dir;
					if (x > y) return dir;
				}
				return 0;
			});
		rs = rs.slice(this.skipN, this.skipN + this.n);
		const cols = this.cols;
		return cols ? rs.map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null])) as Row) : rs;
	}
	first(): Row | undefined {
		return this.limit(1).all()[0];
	}
}
export function main(): void {
	const people: Row[] = [
		{ id: 1, name: 'Ann', city: 'Oslo', age: 31 },
		{ id: 2, name: 'Bob', city: 'Rome', age: 25 },
		{ id: 3, name: 'Cid', city: 'Oslo', age: 44 },
		{ id: 4, name: 'Annika', city: null, age: 25 },
	];
	const orders: Row[] = [
		{ person: 1, total: 10.5, paid: true },
		{ person: 1, total: 4, paid: false },
		{ person: 3, total: 99, paid: true },
		{ person: 9, total: 1, paid: true },
	];
	const from = (t: Row[]) => new Query(t);
	console.log(from(people).where('name', 'like', 'ann%').select('id', 'name').all());
	console.log(from(people).orderBy('age', '-name').select('name', 'age').all());
	console.log(
		from(people)
			.join(orders, 'id', 'person', 'o_')
			.where('o_paid', '=', true)
			.select('name', 'o_total')
			.all(),
	);
	console.log(
		from(people).groupBy('city', { n: ['count'], oldest: ['max', 'age'], mean: ['avg', 'age'] }),
	);
	console.log(
		from(people).where('city', 'in', ['Rome', null]).orderBy('-id').limit(1, 1).all(),
		from(people).where('age', '>', 100).first(),
	);
	console.log(JSON.stringify(from(orders).groupBy('paid', { sum: ['sum', 'total'] })), people[0]);
}
