function pipeline() {
	var f = [].slice.call(arguments);
	return function (x) {
		return f.reduce(function (a, g) {
			return g(a);
		}, x);
	};
}

exports.show = function () {
	console.log(
		pipeline(
			function (x) {
				return x + 1;
			},
			function (x) {
				return x * 2;
			},
			String,
		)(3),
	);
};
