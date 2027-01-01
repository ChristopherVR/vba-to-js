exports.table = (rows, cols) => {
	const w = cols.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c]).length)));
	const line = (cells) =>
		cells.map((x, i) => (isNaN(x) ? String(x).padEnd(w[i]) : String(x).padStart(w[i]))).join(' | ');
	return [
		line(cols),
		w.map((n) => '-'.repeat(n)).join('-+-'),
		...rows.map((r) => line(cols.map((c) => r[c]))),
	].join('\n');
};
exports.csv = (text) => {
	const [head, ...rows] = text.split('\n').map((l) => {
		const out = [];
		let cur = '',
			q = false;
		for (let i = 0; i < l.length; i++) {
			const c = l[i];
			if (q) {
				if (c === '"' && l[i + 1] === '"') {
					cur += c;
					i++;
				} else if (c === '"') q = false;
				else cur += c;
			} else if (c === '"') q = true;
			else if (c === ',') {
				out.push(cur);
				cur = '';
			} else cur += c;
		}
		return [...out, cur];
	});
	return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
};
