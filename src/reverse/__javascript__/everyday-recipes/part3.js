function parse(q) {
	var o = {};
	q.replace(/^\?/, '')
		.split('&')
		.forEach(function (p) {
			var kv = p.split('=');
			o[decodeURIComponent(kv[0])] = kv[1] ? decodeURIComponent(kv[1]) : '';
		});
	return o;
}

exports.show = function () {
	console.log(parse('?a=1&b=x%20y&c'), Object.keys(parse('a&b')).length);
};
