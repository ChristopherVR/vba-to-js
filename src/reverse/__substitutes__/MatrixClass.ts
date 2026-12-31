// A class of numbers in rows: products, a determinant with rows that change places, powers.
type Vec = readonly number[];
class Matrix implements Iterable<Vec> {
	private constructor(private readonly d: number[][]) {}
	static from(rows: Vec[]): Matrix {
		const w = rows[0]?.length ?? 0;
		if (rows.some((r) => r.length !== w)) throw new RangeError('ragged');
		return new Matrix(rows.map((r) => [...r]));
	}
	static identity(n: number): Matrix {
		return new Matrix(
			Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => +(i === j))),
		);
	}
	static zero(r: number, c = r): Matrix {
		return new Matrix(new Array(r).fill(null).map(() => new Array<number>(c).fill(0)));
	}
	get rows(): number {
		return this.d.length;
	}
	get cols(): number {
		return this.d[0]?.length ?? 0;
	}
	at(r: number, c: number): number {
		const v = this.d[r]?.[c];
		if (v === undefined) throw new RangeError(`no cell ${r},${c}`);
		return v;
	}
	times(o: Matrix | number): Matrix {
		if (typeof o === 'number') return new Matrix(this.d.map((r) => r.map((v) => v * o)));
		if (this.cols !== o.rows) throw new RangeError(`${this.cols} != ${o.rows}`);
		const out = Matrix.zero(this.rows, o.cols);
		for (let i = 0; i < this.rows; i++)
			for (let j = 0; j < o.cols; j++)
				for (let k = 0; k < this.cols; k++) out.d[i]![j]! += this.d[i]![k]! * o.d[k]![j]!;
		return out;
	}
	get t(): Matrix {
		return new Matrix(Array.from({ length: this.cols }, (_, c) => this.d.map((r) => r[c]!)));
	}
	det(): number {
		if (this.rows !== this.cols) throw new RangeError('not square');
		const m = this.d.map((r) => r.slice());
		let s = 1;
		for (let i = 0; i < m.length; i++) {
			let p = i;
			while (p < m.length && m[p]![i] === 0) p++;
			if (p === m.length) return 0;
			if (p !== i) {
				[m[p], m[i]] = [m[i]!, m[p]!];
				s = -s;
			}
			s *= m[i]![i]!;
			for (let r = i + 1; r < m.length; r++) {
				const f = m[r]![i]! / m[i]![i]!;
				for (let c = i; c < m.length; c++) m[r]![c]! -= f * m[i]![c]!;
			}
		}
		return s;
	}
	pow(n: number): Matrix {
		let r = Matrix.identity(this.rows),
			b: Matrix = this;
		while (n > 0) {
			if (n & 1) r = r.times(b);
			b = b.times(b);
			n >>= 1;
		}
		return r;
	}
	*[Symbol.iterator](): Generator<Vec> {
		for (const r of this.d) yield r;
	}
	toString(): string {
		const w = Math.max(...this.d.flat().map((v) => String(v).length));
		return this.d.map((r) => r.map((v) => String(v).padStart(w)).join(' ')).join('\n');
	}
}
export function main(): void {
	const m = Matrix.from([
		[2, 0, 1],
		[1, 3, 2],
		[1, 1, 1],
	]);
	console.log(`${m}`);
	console.log(m.det(), m.t.at(0, 2), String(m.times(2).at(1, 1)));
	console.log(String(m.times(Matrix.identity(3))) === String(m));
	console.log(
		Matrix.from([
			[1, 1],
			[1, 0],
		])
			.pow(10)
			.toString(),
	);
	for (const r of m) console.log(r.reduce((a, b) => a + b));
	for (const f of [
		() => m.at(3, 0),
		() => m.times(Matrix.zero(2)),
		() => Matrix.from([[1], [1, 2]]),
		() => Matrix.zero(1, 2).det(),
	])
		try {
			console.log(f());
		} catch (e) {
			if (e instanceof RangeError) console.log('range:', e.message);
			else throw e;
		}
	console.log(
		Matrix.from([
			[0, 1],
			[1, 0],
		]).det(),
		Matrix.from([
			[1, 2],
			[2, 4],
		]).det(),
		[...m].length,
	);
}
