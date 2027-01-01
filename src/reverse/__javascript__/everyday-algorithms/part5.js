function rle(s) {
	var o = '',
		n = 1;
	for (var i = 0; i < s.length; i++) {
		if (s[i] === s[i + 1]) n++;
		else {
			o += s[i] + (n > 1 ? n : '');
			n = 1;
		}
	}
	return o;
}
function unrle(s) {
	return s.replace(/([a-z])(\d+)/g, function (_, c, n) {
		return new Array(+n + 1).join(c);
	});
}

exports.show = function () {
	console.log(rle('aaabcc'), unrle('a3bc2'));
};
