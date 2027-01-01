// A query builder, a matrix and a result type, whose methods have the names of the library's.
interface Row {
	id: number;
	tag: string;
	n: number;
}
class Query {
	private fs: ((r: Row) => boolean)[] = [];
	private by: ((a: Row, b: Row) => number) | null = null;
	private max = Infinity;
	constructor(private readonly rows: readonly Row[]) {}
	filter(f: (r: Row) => boolean) {
		this.fs.push(f);
		return this;
	}
	sort(key: keyof Row, dir: 1 | -1 = 1) {
		this.by = (a, b) => (a[key] < b[key] ? -dir : a[key] > b[key] ? dir : 0);
		return this;
	}
	slice(n: number) {
		this.max = n;
		return this;
	}
	values(): Row[] {
		let out = this.rows.filter((r) => this.fs.every((f) => f(r)));
		if (this.by) out = out.sort(this.by);
		return out.slice(0, this.max);
	}
	map<T>(f: (r: Row) => T): T[] {
		return this.values().map(f);
	}
	find(id: number): Row | undefined {
		return this.rows.find((r) => r.id === id);
	}
}
class Matrix {
	constructor(readonly rows: number[][]) {}
	map(f: (v: number, r: number, c: number) => number) {
		return new Matrix(this.rows.map((row, r) => row.map((v, c) => f(v, r, c))));
	}
	fill(v: number) {
		return this.map(() => v);
	}
	at(r: number, c: number) {
		return this.rows[r]![c]!;
	}
	concat(o: Matrix) {
		return new Matrix([...this.rows, ...o.rows]);
	}
	with(r: number, c: number, v: number) {
		return this.map((x, i, j) => (i === r && j === c ? v : x));
	}
	flat() {
		return this.rows.flat();
	}
	toString() {
		return this.rows.map((r) => r.join(' ')).join('/');
	}
	keys() {
		return this.rows.length;
	}
}
type Opt<T> = Some<T> | None;
class Some<T> {
	constructor(readonly v: T) {}
	map<U>(f: (x: T) => U): Opt<U> {
		return new Some(f(this.v));
	}
	filter(f: (x: T) => boolean): Opt<T> {
		return f(this.v) ? this : new None();
	}
	get(d: T): T {
		return this.v ?? d;
	}
}
class None {
	map(_f: unknown): None {
		return this;
	}
	filter(_f: unknown): None {
		return this;
	}
	get<T>(d: T): T {
		return d;
	}
}
export function main(): void {
	const rows: Row[] = [
		{ id: 1, tag: 'x', n: 5 },
		{ id: 2, tag: 'y', n: 3 },
		{ id: 3, tag: 'x', n: 9 },
	];
	const least = 4;
	const names = ['q', 'w'];
	console.log(
		new Query(rows)
			.filter((r) => r.n > least)
			.sort('n', -1)
			.map((r) => `${r.id}${names[r.id - 1] ?? '?'}`),
		new Query(rows).sort('tag').slice(2).values(),
		new Query(rows).find(2)?.tag,
	);
	const k = 10;
	const m = new Matrix([
		[1, 2],
		[3, 4],
	]);
	console.log(
		`${m.map((v, r, c) => v * k + r - c)}`,
		`${m.concat(m.fill(k))}`,
		m.at(1, 0),
		`${m.with(0, 1, k)}`,
		m.flat(),
		m.keys(),
	);
	const half = (n: number): Opt<number> => (n % 2 ? new None() : new Some(n / 2));
	console.log(
		[8, 7].map((n) =>
			half(n)
				.map((x) => x + k)
				.filter((x) => x > k)
				.get(-1),
		),
	);
}
