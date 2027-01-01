const pipe =
	(...fs) =>
	(x) =>
		fs.reduce((v, f) => f(v), x);
const curry = (f) =>
	function c(...a) {
		return a.length >= f.length ? f(...a) : (...b) => c(...a, ...b);
	};
const zip = (...xs) => xs[0].map((_, i) => xs.map((x) => x[i]));
const uniq = (a) => [...new Set(a)];
const chunk = (a, n) => (a.length ? [a.slice(0, n), ...chunk(a.slice(n), n)] : []);
exports.show = function () {
	console.log(
		pipe(
			(x) => x + 1,
			(x) => x * 2,
			String,
		)(3),
		zip([1, 2], ['a', 'b'], [true, false]),
		uniq([1, 1, 'a', 'a', null, null]),
		chunk([1, 2, 3, 4, 5], 2),
		curry((a, b) => a + b)(1)(2),
	);
};
