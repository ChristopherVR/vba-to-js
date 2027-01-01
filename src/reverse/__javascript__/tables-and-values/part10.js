const u = 'https://a.b/c/d?x=1&y=two%20w#h';
function parse(u) {
	const [, proto, host, path, , q] = /^(\w+):\/\/([^/]+)(\/[^?#]*)?(\?([^#]*))?/.exec(u);
	return {
		proto,
		host,
		path,
		q: Object.fromEntries(q.split('&').map((p) => p.split('=').map(decodeURIComponent))),
	};
}
exports.show = function () {
	console.log(parse(u));
};
