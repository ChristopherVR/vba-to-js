const debounceAll = (o) =>
	Object.fromEntries(
		Object.entries(o).map(([k, f]) => [
			k,
			(...a) => {
				const r = f(...a);
				return [k, r];
			},
		]),
	);
exports.show = function () {
	const w = debounceAll({ add: (a, b) => a + b, neg: (a) => -a });
	console.log(w.add(1, 2), w.neg(3), Object.keys(w));
};
