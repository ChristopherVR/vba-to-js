function quick(a) {
	if (a.length < 2) return a;
	var p = a[0],
		l = [],
		r = [];
	for (var i = 1; i < a.length; i++) (a[i] < p ? l : r).push(a[i]);
	return quick(l).concat(p, quick(r));
}

exports.show = function () {
	console.log(quick([3, 6, 1, 8, 2]));
};
