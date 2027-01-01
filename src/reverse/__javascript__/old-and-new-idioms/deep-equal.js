const deepEq = (a, b) =>
	a === b ||
	(a &&
		b &&
		typeof a === 'object' &&
		typeof b === 'object' &&
		Object.keys(a).length === Object.keys(b).length &&
		Object.keys(a).every((k) => deepEq(a[k], b[k]))) ||
	false;
exports.show = function () {
	console.log(
		deepEq({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }),
		deepEq({ a: 1 }, { a: 2 }),
		deepEq([1], [1, 2]),
		deepEq(null, {}),
		deepEq('x', 'x'),
	);
};
