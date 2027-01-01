function clone(o) {
	if (Array.isArray(o)) return o.map(clone);
	if (o && typeof o === 'object') {
		return Object.keys(o).reduce(function (c, k) {
			c[k] = clone(o[k]);
			return c;
		}, {});
	}
	return o;
}

exports.show = function () {
	var a = { x: [1, 2], y: { z: 3 } };
	var b = clone(a);
	b.x.push(9);
	console.log(a, b);
};
