function memo(fn) {
	var c = {};
	return function (n) {
		return n in c ? c[n] : (c[n] = fn.call(this, n));
	};
}
exports.show = function () {
	var calls = 0;
	var sq = memo(function (n) {
		calls++;
		return n * n;
	});
	console.log(sq(3), sq(3), calls);
};
