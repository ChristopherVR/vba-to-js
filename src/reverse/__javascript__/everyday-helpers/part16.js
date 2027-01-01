function copy(o) {
	var c = Array.isArray(o) ? [] : {};
	for (var k in o) c[k] = o[k];
	return c;
}

exports.show = function () {
	var b = copy({ a: [1] });
	b.a.push(3);
	console.log(b);
};
