var life = function (g) {
	return g.map(function (r, y) {
		return r.map(function (c, x) {
			var n = 0;
			for (var i = -1; i <= 1; i++)
				for (var j = -1; j <= 1; j++) if ((i || j) && g[y + i] && g[y + i][x + j]) n++;
			return n === 3 || (c && n === 2) ? 1 : 0;
		});
	});
};

exports.show = function () {
	console.log(
		life([
			[0, 1, 0],
			[0, 1, 0],
			[0, 1, 0],
		]),
	);
};
