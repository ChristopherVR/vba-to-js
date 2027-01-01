function debounce(f) {
	var n = 0;
	return function () {
		n++;
		return f.apply(this, arguments) + n;
	};
}

exports.show = function () {
	var g = debounce(function (a, b) {
		return a + b;
	});
	console.log(g(1, 2), g(3, 4));
};
