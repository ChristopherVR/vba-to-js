const deep = { a: { b: [{ c: 5 }] } };
const get = (o, p, d) =>
	p
		.split(/[.[\]]+/)
		.filter(Boolean)
		.reduce((x, k) => x?.[k], o) ?? d;

exports.show = function () {
	console.log(get(deep, 'a.b[0].c'), get(deep, 'a.x.y', 'def'), deep?.a?.z?.q);
};
