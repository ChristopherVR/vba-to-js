function clone(o) {
	var c = Array.isArray(o) ? [] : {};
	for (var k in o) {
		c[k] = typeof o[k] === 'object' && o[k] !== null ? clone(o[k]) : o[k];
	}
	return c;
}

exports.show = function () {
	var a = { x: [1, 2], y: { z: 3 }, n: null };
	var b = clone(a);
	b.x.push(9);
	b.y.z = 0;
	console.log(a, b);
};
