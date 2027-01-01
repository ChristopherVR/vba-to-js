const handlers = {
	get: (r) => `G${r.path}`,
	post(r) {
		return `P${r.body.n}`;
	},
};
const route = (r) => (handlers[r.method.toLowerCase()] ?? (() => 405))(r);
exports.show = function () {
	console.log(
		route({ method: 'GET', path: '/a' }),
		route({ method: 'POST', body: { n: 1 } }),
		route({ method: 'PUT' }),
	);
};
