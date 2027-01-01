const parseCsv = (s, { sep = ',', header = true } = {}) => {
	const rows = s
		.trim()
		.split(/\r?\n/)
		.map((l) => {
			const out = [];
			let cur = '',
				q = false;
			for (let i = 0; i < l.length; i++) {
				const c = l[i];
				if (q) {
					if (c === '"' && l[i + 1] === '"') {
						cur += '"';
						i++;
					} else if (c === '"') q = false;
					else cur += c;
				} else if (c === '"') q = true;
				else if (c === sep) {
					out.push(cur);
					cur = '';
				} else cur += c;
			}
			out.push(cur);
			return out;
		});
	if (!header) return rows;
	const [h, ...rest] = rows;
	return rest.map((r) => Object.fromEntries(h.map((k, i) => [k, r[i] ?? null])));
};
exports.show = function () {
	console.log(parseCsv('a,b\n1,"x,""y"""\n2'));
	console.log(parseCsv('p;q', { sep: ';', header: false }));
};
