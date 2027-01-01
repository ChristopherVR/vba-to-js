class A {
	t(...v) {
		const k = 3;
		return v[k] === undefined ? 'none' : v[k];
	}
}
exports.show = function () {
	console.log(new A().t(1), new A().t(1, 2, 3, 4));
};
