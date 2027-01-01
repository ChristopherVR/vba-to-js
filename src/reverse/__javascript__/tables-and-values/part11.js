const t = { a: { b: { c: 1 } } };
const get = (o, p, d) => p.split('.').reduce((x, k) => x?.[k], o) ?? d;
const set = (o, p, v) => {
	const ks = p.split('.');
	const last = ks.pop();
	ks.reduce((x, k) => (x[k] ??= {}), o)[last] = v;
	return o;
};
exports.show = function () {
	console.log(get(t, 'a.b.c'), get(t, 'a.x.c', 'none'), JSON.stringify(set(t, 'a.y.z', 5)));
};
