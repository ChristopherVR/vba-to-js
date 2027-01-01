function Matrix(r) {
	if (!(this instanceof Matrix)) return new Matrix(r);
	this.r = r;
}
Matrix.prototype.map = function (f) {
	return Matrix(
		this.r.map(function (x, i) {
			return x.map(function (v, j) {
				return f.call(this, v, i, j);
			}, this);
		}, this),
	);
};
Matrix.prototype.toString = function () {
	return this.r.join(';');
};
exports.show = function () {
	console.log(
		String(
			Matrix([
				[1, 2],
				[3, 4],
			]).map(function (v, i) {
				return v * 10 + i;
			}),
		),
	);
};
