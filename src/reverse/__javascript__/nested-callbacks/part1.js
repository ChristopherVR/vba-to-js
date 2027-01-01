function parseQuery(s) {
	return s
		.replace(/^\?/, '')
		.split('&')
		.reduce(function (o, p) {
			var kv = p.split('=');
			var k = decodeURIComponent(kv[0]);
			if (o[k] !== undefined) {
				if (!Array.isArray(o[k])) o[k] = [o[k]];
				o[k].push(kv[1]);
			} else o[k] = kv[1];
			return o;
		}, {});
}
exports.show = function () {
	console.log(parseQuery('?a=1&b=2&a=3&c'));
};
