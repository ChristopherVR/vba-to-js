class Grid {
	static from(text) {
		const rows = text
			.trim()
			.split('\n')
			.map((l) => [...l.trim()]);
		return new Grid(rows[0].length, rows.length, (x, y) => rows[y][x]);
	}
	constructor(w, h, fill) {
		this.w = w;
		this.h = h;
		this.cells = Array.from({ length: h }, (_, y) =>
			Array.from({ length: w }, (_, x) => (typeof fill === 'function' ? fill(x, y) : fill)),
		);
	}
	get(x, y) {
		return this.cells[y]?.[x];
	}
	set(x, y, v) {
		this.cells[y][x] = v;
		return this;
	}
	*[Symbol.iterator]() {
		for (let y = 0; y < this.h; y++)
			for (let x = 0; x < this.w; x++) yield { x, y, v: this.cells[y][x] };
	}
	near(x, y) {
		return [
			[0, 1],
			[1, 0],
			[0, -1],
			[-1, 0],
		]
			.map(([dx, dy]) => ({ x: x + dx, y: y + dy }))
			.filter((p) => this.get(p.x, p.y) !== undefined);
	}
	toString() {
		return this.cells.map((r) => r.join('')).join('\n');
	}
}
module.exports = { Grid };
