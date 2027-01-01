class Matrix {
	static identity(n) {
		const m = new Matrix(n, n);
		for (let i = 0; i < n; i++) m.set(i, i, 1);
		return m;
	}
	constructor(r, c) {
		this.r = r;
		this.c = c;
		this.d = new Float64Array(r * c);
	}
	get(i, j) {
		return this.d[i * this.c + j];
	}
	set(i, j, v) {
		this.d[i * this.c + j] = v;
		return this;
	}
	mul(o) {
		const m = new Matrix(this.r, o.c);
		for (let i = 0; i < m.r; i++)
			for (let j = 0; j < m.c; j++) {
				let s = 0;
				for (let k = 0; k < this.c; k++) s += this.get(i, k) * o.get(k, j);
				m.set(i, j, s);
			}
		return m;
	}
	toArray() {
		return Array.from({ length: this.r }, (_, i) =>
			Array.from({ length: this.c }, (_, j) => this.get(i, j)),
		);
	}
}
exports.show = function () {
	const a = new Matrix(2, 2).set(0, 0, 1).set(0, 1, 2).set(1, 0, 3).set(1, 1, 4);
	console.log(a.mul(Matrix.identity(2)).toArray(), a.mul(a).toArray());
};
