function Matrix(r) {
	this.rows = r;
}
Matrix.identity = function (n) {
	var r = [];
	for (var i = 0; i < n; i++) {
		r[i] = [];
		for (var j = 0; j < n; j++) r[i][j] = +(i === j);
	}
	return new Matrix(r);
};
Matrix.prototype.times = function (o) {
	var self = this;
	return new Matrix(
		self.rows.map(function (row) {
			return o.rows[0].map(function (_, j) {
				return row.reduce(function (s, x, k) {
					return s + x * o.rows[k][j];
				}, 0);
			});
		}),
	);
};

exports.show = function () {
	var m = new Matrix([
		[1, 2],
		[3, 4],
	]);
	console.log(m.times(Matrix.identity(2)).rows, m.times(m).rows);
};
