function f(...v) {
	if (v[1]) return v[1].x;
	return v[0];
}
exports.show = function () {
	console.log(f(1), f(1, { x: 4 }));
};
