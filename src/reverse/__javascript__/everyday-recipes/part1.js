function memo(fn) {
	var cache = {};
	return function (n) {
		if (cache[n] === undefined) cache[n] = fn(n);
		return cache[n];
	};
}
var calls = 0;
var sq = memo(function (n) {
	calls++;
	return n * n;
});

exports.show = function () {
	console.log(sq(4), sq(4), calls);
};
