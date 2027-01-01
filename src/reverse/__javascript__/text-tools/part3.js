const diff = (a, b) => {
	const m = a.length,
		n = b.length;
	const t = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
	for (let i = m - 1; i >= 0; i--)
		for (let j = n - 1; j >= 0; j--)
			t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
	const out = [];
	let i = 0,
		j = 0;
	while (i < m && j < n) {
		if (a[i] === b[j]) {
			out.push('  ' + a[i]);
			i++;
			j++;
		} else if (t[i + 1][j] >= t[i][j + 1]) out.push('- ' + a[i++]);
		else out.push('+ ' + b[j++]);
	}
	while (i < m) out.push('- ' + a[i++]);
	while (j < n) out.push('+ ' + b[j++]);
	return out;
};
exports.show = function () {
	console.log(diff(['a', 'b', 'c', 'd'], ['a', 'c', 'x', 'd']).join('|'));
};
