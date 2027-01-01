function lev(a, b) {
	var d = [];
	for (var i = 0; i <= a.length; i++) {
		d[i] = [i];
	}
	for (var j = 0; j <= b.length; j++) d[0][j] = j;
	for (i = 1; i <= a.length; i++)
		for (j = 1; j <= b.length; j++)
			d[i][j] = Math.min(
				d[i - 1][j] + 1,
				d[i][j - 1] + 1,
				d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
			);
	return d[a.length][b.length];
}

exports.show = function () {
	console.log(lev('kitten', 'sitting'), lev('', 'ab'));
};
