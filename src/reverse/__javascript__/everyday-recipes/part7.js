var routes = [];
function route(m, p, h) {
	routes.push({ method: m, parts: p.split('/'), handler: h });
}
function find(m, u) {
	var parts = u.split('/');
	for (var i = 0; i < routes.length; i++) {
		var r = routes[i],
			params = {},
			ok = r.method === m && r.parts.length === parts.length;
		for (var j = 0; ok && j < parts.length; j++) {
			if (r.parts[j][0] === ':') params[r.parts[j].slice(1)] = parts[j];
			else if (r.parts[j] !== parts[j]) ok = false;
		}
		if (ok) return r.handler(params);
	}
	return 404;
}

exports.show = function () {
	route('GET', '/u/:id', function (p) {
		return 'user ' + p.id;
	});
	console.log(find('GET', '/u/7'), find('GET', '/x'), find('POST', '/u/7'));
};
