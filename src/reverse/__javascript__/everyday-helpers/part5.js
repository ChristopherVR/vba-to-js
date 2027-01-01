function clone(o) {
	if (o === null || typeof o !== 'object') return o;
	var c = Array.isArray(o) ? [] : {};
	for (var k in o) c[k] = clone(o[k]);
	return c;
}

exports.show = function () {
	var a = { x: [1, 2], y: { z: 3 } };
	var b = clone(a);
	b.x.push(9);
	b.y.z = 0;
	console.log(a, b);
};
