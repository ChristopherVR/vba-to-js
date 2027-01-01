function throttle(n, f) {
	var c = 0;
	return function () {
		if (c++ % n === 0) f.apply(null, arguments);
	};
}

exports.show = function () {
	var r = [];
	var t = throttle(2, function (x) {
		r.push(x);
	});
	[1, 2, 3, 4, 5].forEach(function (x) {
		t(x);
	});
	console.log(r);
};
