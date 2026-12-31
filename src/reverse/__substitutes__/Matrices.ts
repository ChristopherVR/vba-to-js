// Matrices, and statistics that sort what a reduce gives.
class Matrix {
	private constructor(private readonly cells: number[][]) {}
	static of(rows: number[][]): Matrix {
		return new Matrix(rows.map((r) => [...r]));
	}
	static identity(n: number): Matrix {
		return new Matrix(
			Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))),
		);
	}
	get size(): [number, number] {
		return [this.cells.length, this.cells[0]?.length ?? 0];
	}
	times(o: Matrix): Matrix {
		const [n, k] = this.size;
		const [, m] = o.size;
		const out = Matrix.zero(n, m);
		for (let i = 0; i < n; i++)
			for (let j = 0; j < m; j++)
				for (let x = 0; x < k; x++) out.cells[i]![j]! += this.cells[i]![x]! * o.cells[x]![j]!;
		return out;
	}
	static zero(n: number, m: number): Matrix {
		return new Matrix(new Array(n).fill(null).map(() => new Array<number>(m).fill(0)));
	}
	power(p: number): Matrix {
		let r = Matrix.identity(this.size[0]),
			b: Matrix = this;
		while (p > 0) {
			if (p & 1) r = r.times(b);
			b = b.times(b);
			p >>= 1;
		}
		return r;
	}
	transpose(): Matrix {
		return new Matrix(this.cells[0]!.map((_, j) => this.cells.map((r) => r[j]!)));
	}
	det(): number {
		const a = this.cells.map((r) => r.slice());
		let d = 1;
		for (let i = 0; i < a.length; i++) {
			let p = i;
			while (p < a.length && a[p]![i] === 0) p++;
			if (p === a.length) return 0;
			if (p !== i) {
				[a[i], a[p]] = [a[p]!, a[i]!];
				d = -d;
			}
			d *= a[i]![i]!;
			for (let r = i + 1; r < a.length; r++) {
				const f = a[r]![i]! / a[i]![i]!;
				for (let c = i; c < a.length; c++) a[r]![c]! -= f * a[i]![c]!;
			}
		}
		return d;
	}
	toString(): string {
		const w = Math.max(...this.cells.flat().map((x) => String(x).length));
		return this.cells.map((r) => r.map((x) => String(x).padStart(w)).join(' ')).join('\n');
	}
}
const stats = (xs: number[]) => {
	const n = xs.length,
		mean = xs.reduce((a, b) => a + b, 0) / n;
	const sorted = [...xs].sort((a, b) => a - b);
	const mid = n >> 1;
	return {
		n,
		mean,
		median: n % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2,
		sd: Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / (n - 1)),
		mode: [...xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<number, number>())].sort(
			([a, i], [b, j]) => j - i || a - b,
		)[0]![0],
	};
};
export function main(): void {
	const fib = Matrix.of([
		[1, 1],
		[1, 0],
	]).power(30);
	console.log(`${fib}`);
	console.log(
		String(
			Matrix.of([
				[1, 2, 3],
				[4, 5, 6],
			]).transpose(),
		),
	);
	console.log(
		Matrix.of([
			[2, 0, 1],
			[1, 3, 2],
			[1, 1, 1],
		]).det(),
		Matrix.of([
			[0, 1],
			[1, 0],
		]).det(),
		Matrix.of([
			[1, 2],
			[2, 4],
		]).det(),
	);
	const s = stats([4, 8, 15, 16, 23, 42, 8]);
	console.log(s.n, s.mean.toFixed(3), s.median, s.sd.toFixed(4), s.mode);
	const { mean, ...others } = s;
	console.log(Object.keys(others).join(), Math.round(mean));
	console.log(Matrix.identity(2).size, Matrix.zero(0, 0).size);
}
