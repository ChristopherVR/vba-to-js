const idx = (xs, k) => {
	const m = new Map();
	xs.forEach((x) => m.set(x[k], x));
	return m;
};
exports.show = function () {
	const i = idx(
		[
			{ id: 1, n: 'a' },
			{ id: 2, n: 'b' },
		],
		'id',
	);
	console.log(i.get(2).n, i);
	for (const [k, v] of i) console.log(k, v.n);
};
