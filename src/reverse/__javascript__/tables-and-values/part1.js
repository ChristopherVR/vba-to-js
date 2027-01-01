const o = {
	b: 1,
	a: 2,
	get sum() {
		return this.a + this.b;
	},
};
exports.show = function () {
	const { sum, ...rest } = o;
	console.log(sum, rest);
	delete rest.b;
	console.log(rest, Object.keys(o).sort(), 'x' in rest);
	for (const [i, k] of Object.keys(o).entries()) console.log(i, k);
};
