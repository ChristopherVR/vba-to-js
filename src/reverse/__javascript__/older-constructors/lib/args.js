module.exports = function parse(argv, spec) {
	const out = { _: [] };
	for (let i = 0; i < argv.length; i++) {
		const m = /^--?([\w-]+)(?:=(.*))?$/.exec(argv[i]);
		if (!m) {
			out._.push(argv[i]);
			continue;
		}
		const key = (spec.alias || {})[m[1]] || m[1].replace(/-(\w)/g, (_, c) => c.toUpperCase());
		if (m[2] !== undefined) out[key] = m[2];
		else if ((spec.boolean || []).includes(key)) out[key] = true;
		else out[key] = argv[++i];
	}
	return Object.assign({}, spec.default, out);
};
