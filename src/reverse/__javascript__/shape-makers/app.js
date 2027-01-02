// Makers in a registry that hand on whatever arguments they get.
const registry = require('./src/registry');
require('./src/shapes');

const area = (w, h = w) => w * h;
const handed = (...args) => area(...args);

exports.main = function () {
	const all = [registry.make('circle', 1), registry.make('rect', 2, 3), registry.make('rect', 4)];
	console.log(all.map((s) => `${s.kind}:${s.area().toFixed(2)}`).join());
	console.log(registry.make('none'), registry.names().join());
	console.log(registry.make('tile', 5).area(), registry.make('tile', 5, 2, 'x').label);
	let unset;
	const size = { w: 3 };
	console.log(handed(3), handed(3, 4), area(4, unset), area(size.w, size.h), area(5, [1][1]));
};
