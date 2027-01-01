function spiral(m) {
	var o = [];
	while (m.length) {
		o = o.concat(m.shift());
		m.forEach(function (r) {
			if (r.length) o.push(r.pop());
		});
		if (m.length) o = o.concat(m.pop().reverse());
		for (var i = m.length - 1; i >= 0; i--) if (m[i].length) o.push(m[i].shift());
	}
	return o;
}

exports.show = function () {
	console.log(
		spiral([
			[1, 2, 3],
			[4, 5, 6],
			[7, 8, 9],
		]),
	);
};
