const groupBy = (xs, f) =>
	xs.reduce((m, x) => {
		const k = f(x);
		(m[k] = m[k] || []).push(x);
		return m;
	}, {});
const pipe =
	(...fs) =>
	(x) =>
		fs.reduce((v, f) => f(v), x);
exports.show = function () {
	console.log(groupBy([1, 2, 3, 4], (n) => (n % 2 ? 'odd' : 'even')));
	console.log(
		pipe(
			(x) => x + 1,
			(x) => x * 2,
			String,
			(s) => s.padStart(4, '0'),
		)(4),
	);
	console.log(
		Object.entries(groupBy(['aa', 'b', 'cc'], (s) => s.length))
			.map(([k, v]) => k + ':' + v.join('/'))
			.join(';'),
	);
};
