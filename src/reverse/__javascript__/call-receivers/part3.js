function debounce(fn) {
	var calls = [];
	return function () {
		calls.push(arguments.length);
		return fn.apply(this, arguments);
	};
}
exports.show = function () {
	var o = {
		k: 3,
		f: debounce(function (a) {
			return this.k + a;
		}),
	};
	console.log(o.f(1), o.f(2, 3));
};
