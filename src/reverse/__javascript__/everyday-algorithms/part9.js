function interval(a) {
	a.sort(function (x, y) {
		return x[0] - y[0];
	});
	var o = [a[0]];
	for (var i = 1; i < a.length; i++) {
		var last = o[o.length - 1];
		if (a[i][0] <= last[1]) last[1] = Math.max(last[1], a[i][1]);
		else o.push(a[i]);
	}
	return o;
}

exports.show = function () {
	console.log(
		interval([
			[1, 3],
			[8, 10],
			[2, 6],
		]),
	);
};
