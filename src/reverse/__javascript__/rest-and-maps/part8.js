function count(xs) {
	const m = new Map();
	for (const x of xs) m.set(x, (m.get(x) || 0) + 1);
	return m;
}
exports.show = function () {
	const c = count(['a', 'b', 'a']);
	console.log(c, [...c.entries()].sort((a, b) => b[1] - a[1])[0]);
};
