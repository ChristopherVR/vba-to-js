function curry(fn) {
	return function c() {
		var a = [].slice.call(arguments);
		if (a.length >= 3) return fn.apply(null, a);
		return function () {
			return c.apply(null, a.concat([].slice.call(arguments)));
		};
	};
}

exports.show = function () {
	var add = curry(function (a, b, c) {
		return a + b + c;
	});
	console.log(add(1)(2)(3), add(1, 2)(3), add(1, 2, 3));
};
