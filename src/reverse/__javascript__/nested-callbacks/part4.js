var compose = function () {
	var fs = [].slice.call(arguments);
	return function (x) {
		return fs.reduceRight(function (a, f) {
			return f(a);
		}, x);
	};
};
var add = function (n) {
	return function (x) {
		return x + n;
	};
};
exports.show = function () {
	console.log(
		compose(add(1), function (x) {
			return x * 2;
		})(5),
	);
};
