const groups = (xs, f) =>
	xs.reduce((m, x) => {
		const k = f(x);
		m.set(k, [...(m.get(k) || []), x]);
		return m;
	}, new Map());
exports.show = function () {
	const g = groups(['apple', 'bean', 'avocado', 'beet'], (w) => w[0]);
	for (const [k, v] of g) console.log(k, v.length, v.join('+'));
	console.log(g);
};
