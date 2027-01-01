const reg = {};
const define = (name, deps, f) => {
	reg[name] = { deps, f, inst: null };
};
const req = (name) => {
	const m = reg[name];
	if (!m) throw new Error('no ' + name);
	if (!m.inst) m.inst = m.f(...m.deps.map(req));
	return m.inst;
};
exports.show = function () {
	define('log', [], () => {
		const l = [];
		return { add: (s) => l.push(s), all: () => l };
	});
	define('svc', ['log'], (log) => ({
		go(x) {
			log.add('go ' + x);
			return x * 2;
		},
	}));
	console.log(req('svc').go(4), req('svc').go(5), req('log').all());
	try {
		req('x');
	} catch (e) {
		console.log(e.message);
	}
};
