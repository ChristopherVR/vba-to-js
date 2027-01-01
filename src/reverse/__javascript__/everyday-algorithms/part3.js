function dijkstra(g, s) {
	var d = {},
		q = [s];
	for (var k in g) d[k] = Infinity;
	d[s] = 0;
	while (q.length) {
		q.sort(function (a, b) {
			return d[a] - d[b];
		});
		var n = q.shift();
		for (var m in g[n]) {
			var alt = d[n] + g[n][m];
			if (alt < d[m]) {
				d[m] = alt;
				q.push(m);
			}
		}
	}
	return d;
}

exports.show = function () {
	console.log(dijkstra({ a: { b: 1, c: 4 }, b: { c: 2 }, c: {}, z: {} }, 'a'));
};
