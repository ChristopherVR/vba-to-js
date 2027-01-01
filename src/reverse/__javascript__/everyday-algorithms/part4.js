function knap(w, v, c) {
	var t = [];
	for (var i = 0; i <= w.length; i++) {
		t.push([]);
		for (var j = 0; j <= c; j++) {
			if (!i || !j) t[i][j] = 0;
			else if (w[i - 1] <= j) t[i][j] = Math.max(v[i - 1] + t[i - 1][j - w[i - 1]], t[i - 1][j]);
			else t[i][j] = t[i - 1][j];
		}
	}
	return t[w.length][c];
}

exports.show = function () {
	console.log(knap([1, 3, 4], [15, 20, 30], 4));
};
