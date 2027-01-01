function groupBy(a, f) {
	return a.reduce(function (r, x) {
		var k = typeof f === 'function' ? f(x) : x[f];
		(r[k] || (r[k] = [])).push(x);
		return r;
	}, {});
}

exports.show = function () {
	console.log(
		groupBy([1, 2, 3, 4], function (x) {
			return x % 2 ? 'odd' : 'even';
		}),
		groupBy(
			[
				{ t: 'a', n: 1 },
				{ t: 'b', n: 2 },
				{ t: 'a', n: 3 },
			],
			't',
		),
	);
};
