// Matrices, statistics, a histogram and a table as text.
type Row = readonly number[];
class Matrix {
	private constructor(private readonly d: number[][]) {}
	static of(...rows: Row[]): Matrix {
		return new Matrix(rows.map((r) => [...r]));
	}
	static identity(n: number): Matrix {
		return new Matrix(
			Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))),
		);
	}
	get shape(): [number, number] {
		return [this.d.length, this.d[0]?.length ?? 0];
	}
	at(i: number, j: number): number {
		return this.d[i]![j]!;
	}
	times(o: Matrix): Matrix {
		const [n, m] = this.shape;
		const [m2, p] = o.shape;
		if (m !== m2) throw new RangeError(`${n}x${m} * ${m2}x${p}`);
		return new Matrix(
			this.d.map((r) =>
				Array.from({ length: p }, (_, j) => r.reduce((s, v, k) => s + v * o.at(k, j), 0)),
			),
		);
	}
	transpose(): Matrix {
		return new Matrix((this.d[0] ?? []).map((_, j) => this.d.map((r) => r[j]!)));
	}
	det(): number {
		const [n] = this.shape;
		if (n === 1) return this.at(0, 0);
		if (n === 2) return this.at(0, 0) * this.at(1, 1) - this.at(0, 1) * this.at(1, 0);
		return this.d[0]!.reduce(
			(s, v, j) =>
				s +
				(j % 2 ? -1 : 1) *
					v *
					new Matrix(this.d.slice(1).map((r) => r.filter((_, k) => k !== j))).det(),
			0,
		);
	}
	power(k: number): Matrix {
		let r = Matrix.identity(this.shape[0]);
		let b: Matrix = this;
		while (k > 0) {
			if (k & 1) r = r.times(b);
			b = b.times(b);
			k >>= 1;
		}
		return r;
	}
	toString(): string {
		return this.d.map((r) => r.join(' ')).join('\n');
	}
}
const stats = (xs: Row) => {
	const n = xs.length;
	const sorted = [...xs].sort((a, b) => a - b);
	const mean = xs.reduce((a, b) => a + b, 0) / n;
	const mid = n >> 1;
	return {
		mean,
		median: n % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2,
		sd: Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / n),
		min: sorted[0]!,
		max: sorted.at(-1)!,
	};
};
function histogram(xs: Row, bins: number): string[] {
	const { min, max } = stats(xs);
	const w = (max - min) / bins || 1;
	const c = new Array<number>(bins).fill(0);
	for (const x of xs) c[Math.min(bins - 1, Math.floor((x - min) / w))]!++;
	return c.map((n, i) => `${(min + i * w).toFixed(1).padStart(5)} | ${'#'.repeat(n)}`);
}
function table(rows: Record<string, string | number>[]): string {
	const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
	const w = cols.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c] ?? '').length)));
	const line = (cells: string[]): string =>
		cells
			.map((s, i) => s.padEnd(w[i]!))
			.join(' | ')
			.trimEnd();
	return [
		line(cols),
		w.map((n) => '-'.repeat(n)).join('-+-'),
		...rows.map((r) => line(cols.map((c) => String(r[c] ?? '')))),
	].join('\n');
}
export function main(): void {
	const a = Matrix.of([1, 2], [3, 4]);
	console.log(
		`${a.times(a)}`,
		a.det(),
		String(a.transpose()),
		Matrix.of([2, 0, 1], [1, 3, 2], [1, 1, 1]).det(),
		Matrix.of([1, 1], [1, 0]).power(30).at(0, 1),
	);
	try {
		a.times(Matrix.of([1, 2, 3]));
	} catch (e) {
		console.log(String(e));
	}
	const xs = [3, 1, 4, 1, 5, 9, 2, 6, 5, 3];
	const s = stats(xs);
	console.log(s.mean, s.median, s.sd.toFixed(4), s.min, s.max);
	console.log(histogram(xs, 4).join('\n'));
	console.log(
		table([
			{ name: 'ann', age: 31 },
			{ name: 'bob', city: 'Oslo' },
			{ name: 'christina', age: 7, city: 'NY' },
		]),
	);
}
