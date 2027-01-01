const walk = (o, f, path = []) => {
	Object.entries(o).forEach(([k, v]) => {
		const p = [...path, k];
		if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, f, p);
		else f(p.join('.'), v);
	});
};
const setPath = (o, p, v) => {
	const ks = p.split('.');
	const last = ks.pop();
	let at = o;
	for (const k of ks) at = at[k] ??= {};
	at[last] = v;
	return o;
};
exports.show = function () {
	const flat = {};
	walk({ a: { b: 1, c: { d: [1, 2] } }, e: null, f: 'x' }, (k, v) => {
		flat[k] = v;
	});
	console.log(flat);
	const o = {};
	for (const [k, v] of Object.entries(flat)) setPath(o, k, v);
	console.log(JSON.stringify(o));
	delete o.a.b;
	console.log('b' in o.a, Object.keys(o));
};
