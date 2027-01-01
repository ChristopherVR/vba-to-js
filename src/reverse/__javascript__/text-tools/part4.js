const topo = (g) => {
	const seen = {},
		out = [];
	const visit = (n, path) => {
		if (path.includes(n)) throw new Error('cycle ' + [...path, n].join('>'));
		if (seen[n]) return;
		seen[n] = true;
		(g[n] || []).forEach((d) => visit(d, [...path, n]));
		out.push(n);
	};
	Object.keys(g).forEach((n) => visit(n, []));
	return out;
};
exports.show = function () {
	console.log(topo({ app: ['db', 'log'], db: ['log'], log: [] }));
	try {
		topo({ a: ['b'], b: ['a'] });
	} catch (e) {
		console.log(e.message);
	}
};
