const lru = (n) => {
	const m = new Map();
	return {
		get(k) {
			if (!m.has(k)) return;
			const v = m.get(k);
			m.delete(k);
			m.set(k, v);
			return v;
		},
		set(k, v) {
			m.delete(k);
			m.set(k, v);
			if (m.size > n) m.delete(m.keys().next().value);
			return this;
		},
		keys: () => [...m.keys()],
	};
};
exports.show = function () {
	const c = lru(2).set('a', 1).set('b', 2);
	c.get('a');
	c.set('c', 3);
	console.log(c.keys(), c.get('b'), c.get('a'));
};
