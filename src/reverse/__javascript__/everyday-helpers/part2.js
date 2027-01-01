function perms(a) {
	var out = [];
	(function go(pre, rest) {
		if (!rest.length) {
			out.push(pre);
			return;
		}
		rest.forEach(function (x, i) {
			go(pre.concat(x), rest.slice(0, i).concat(rest.slice(i + 1)));
		});
	})([], a);
	return out;
}

exports.show = function () {
	console.log(perms([1, 2, 3]).length, perms(['a', 'b']));
};
