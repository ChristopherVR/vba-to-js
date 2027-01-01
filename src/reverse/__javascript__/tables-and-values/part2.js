class P {
	constructor(a, b) {
		this.a = a;
		this.b = b;
	}
	sum() {
		return this.a + this.b;
	}
}
exports.show = function () {
	const { a, ...rest } = new P(1, 2);
	console.log(a, rest);
	const p = { ...new P(3, 4), c: 5 };
	console.log(p);
	const f = ({ a, ...r }) => [a, r];
	console.log(f(new P(5, 6)), f({ a: 1, z: 2 }));
};
