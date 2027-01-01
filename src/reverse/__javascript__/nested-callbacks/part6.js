function Rows(r) {
	this.r = r;
}
Rows.prototype.map = function (f) {
	return new Rows(
		this.r.map(function (x, i) {
			return x.map(function (v, j) {
				return f.call(this, v, i, j);
			}, this);
		}, this),
	);
};
exports.show = function () {
	console.log(
		new Rows([
			[1, 2],
			[3, 4],
		])
			.map(function (v, i) {
				return v * 10 + i;
			})
			.r.join(';'),
	);
};
