export type Row = number[];
export default class Matrix implements Iterable<Row> {
	static identity(n: number) {
		return Matrix.from(n, n, (r, c) => (r === c ? 1 : 0));
	}
	static from(rows: number, cols: number, f: (r: number, c: number) => number) {
		return new Matrix(
			Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => f(r, c))),
		);
	}
	constructor(private readonly cells: Row[]) {
		if (new Set(cells.map((r) => r.length)).size > 1) throw new RangeError('ragged');
	}
	get rows() {
		return this.cells.length;
	}
	get cols() {
		return this.cells[0]?.length ?? 0;
	}
	at(r: number, c: number): number {
		const v = this.cells[r]?.[c];
		if (v === undefined) throw new RangeError(`(${r}, ${c})`);
		return v;
	}
	times(o: Matrix | number): Matrix {
		if (typeof o === 'number')
			return Matrix.from(this.rows, this.cols, (r, c) => this.at(r, c) * o);
		if (o.rows !== this.cols) throw new RangeError(`${this.cols} != ${o.rows}`);
		return Matrix.from(this.rows, o.cols, (r, c) =>
			this.cells[r]!.reduce((s, v, k) => s + v * o.at(k, c), 0),
		);
	}
	get transposed() {
		return Matrix.from(this.cols, this.rows, (r, c) => this.at(c, r));
	}
	determinant(): number {
		const m = this.cells.map((r) => [...r]);
		let d = 1;
		for (let i = 0; i < m.length; i++) {
			let p = i;
			while (p < m.length && m[p]![i] === 0) p++;
			if (p === m.length) return 0;
			if (p !== i) {
				[m[i], m[p]] = [m[p]!, m[i]!];
				d = -d;
			}
			d *= m[i]![i]!;
			for (let r = i + 1; r < m.length; r++) {
				const k = m[r]![i]! / m[i]![i]!;
				for (let c = i; c < m.length; c++) m[r]![c]! -= k * m[i]![c]!;
			}
		}
		return d;
	}
	*[Symbol.iterator]() {
		for (const r of this.cells) yield [...r];
	}
	toString() {
		return this.cells.map((r) => r.join(' ')).join('\n');
	}
	toJSON() {
		return { rows: this.rows, cells: this.cells };
	}
}
