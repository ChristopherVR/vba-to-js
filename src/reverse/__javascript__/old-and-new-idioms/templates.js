const tpl = (s, d) =>
	s.replace(/\{\{\s*([\w.]+)(?:\s*\|\s*(\w+))?\s*\}\}/g, (_, p, f) => {
		const v = p.split('.').reduce((o, k) => (o == null ? o : o[k]), d);
		const fs = { up: (x) => String(x).toUpperCase(), len: (x) => x.length };
		return v == null ? '' : f ? fs[f](v) : v;
	});
exports.show = function () {
	console.log(
		tpl('Hi {{ user.name | up }}, {{n}} {{ none.x }}{{ list | len }}!', {
			user: { name: 'ann' },
			n: 3,
			list: [1, 2],
		}),
	);
};
