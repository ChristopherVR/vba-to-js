const t = (s, ...v) => s.map((x, i) => x + (v[i] || '')).join();
exports.show = function () {
	console.log(t([1, 2], 6));
};
