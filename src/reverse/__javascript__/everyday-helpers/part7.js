var u = {
	isString: function (x) {
		return typeof x === 'string';
	},
	pluck: function (a, k) {
		return a.map(function (o) {
			return o[k];
		});
	},
	uniq: function (a) {
		return a.filter(function (x, i) {
			return a.indexOf(x) === i;
		});
	},
	range: function (a, b, s) {
		var r = [];
		if (b === undefined) {
			b = a;
			a = 0;
		}
		for (var i = a; i < b; i += s || 1) r.push(i);
		return r;
	},
};

exports.show = function () {
	console.log(
		u.isString('a'),
		u.pluck([{ a: 1 }, { a: 2 }], 'a'),
		u.uniq([1, 1, 2]),
		u.range(3),
		u.range(1, 6, 2),
	);
};
