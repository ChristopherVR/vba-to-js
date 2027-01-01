const groupBy = (xs, f) => xs.reduce((m, x) => m.set(f(x), [...(m.get(f(x)) || []), x]), new Map());

exports.show = function () {
	const g = groupBy(['one', 'two', 'three'], (s) => s.length);
	for (const [k, v] of g) console.log(k, v);
	console.log(Object.fromEntries(g));
};
