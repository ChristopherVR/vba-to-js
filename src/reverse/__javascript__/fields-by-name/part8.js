class Vec {
	constructor(x, y) {
		this.x = x;
		this.y = y;
	}
	map(f) {
		const r = new Vec(0, 0);
		for (const k of ['x', 'y']) r[k] = f(this[k], k);
		return r;
	}
}
exports.show = function () {
	const v = new Vec(1, 2).map((n, k) => n * (k === 'x' ? 10 : 20));
	console.log(v, v['x'], 'y' in v, 'z' in v);
};
