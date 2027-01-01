class P {
	constructor(x) {
		this.x = x;
		Object.freeze(this);
	}
	with(x) {
		return Object.freeze(new P(x));
	}
}
exports.show = function () {
	const p = new P(1);
	const q = p.with(2);
	Object.freeze(q);
	const o = { a: 1 };
	Object.freeze(o);
	console.log(p.x, q.x, o.a, Object.freeze([1, 2]).length);
	const xs = [3];
	Object.freeze(xs);
	Object.freeze(p).x;
	console.log(xs);
};
