const t = (...v) => [1, 2].map((x, i) => x + v[i]).join();
exports.show = function () {
	console.log(t(5, 6));
};
