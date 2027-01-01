function Counter() {
	this.n = 0;
}
Counter.prototype.addAll = function (xs) {
	xs.forEach(function (x) {
		this.n += x;
	}, this);
	return this;
};
Counter.prototype.later = function (xs) {
	var that = this;
	xs.forEach(function (x) {
		that.n -= x;
	});
	return that.n;
};
exports.show = function () {
	console.log(new Counter().addAll([1, 2, 3]).later([1]));
};
