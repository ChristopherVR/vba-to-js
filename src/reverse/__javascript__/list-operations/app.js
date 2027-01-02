'use strict';
// Functions that change a list they are given, reached through a table, a list, a Map or a variable.
const ops = {
	add: (list, v) => {
		list.push(v);
	},
	drop: (list) => list.pop(),
	size: (list) => list.length,
	same: (list) => list,
	down: (list) => list.sort((a, b) => b - a),
	text: (list) => list.reverse().join('-'),
};
const steps = [(out) => out.push('first'), (out) => out.push('second')];
const byName = new Map([['twice', (list, v) => list.push(v, v)]]);
const grid = {
	fill(rows, v) {
		for (const row of rows) row.fill(v);
	},
	set(rows, x, y, v) {
		rows[y][x] = v;
	},
};
const plugins = [
	(ctx) => {
		ctx.lines.push(ctx.name + 1);
	},
	(ctx) => {
		ctx.lines.unshift(ctx.name + 2);
	},
];
const append = (list) => {
	list.push('end');
};

exports.main = function () {
	const list = [5];
	for (const [name, v] of [['add', 7], ['add', 6], ['drop'], ['add', 9], ['missing', 1]])
		ops[name]?.(list, v);
	console.log(list, ops.size(list), ops.same(list) === list);
	const sorted = ops['down'](list);
	sorted.push(1);
	console.log(list, sorted === list, ops.text(list), list);

	const out = [];
	for (const step of steps) step(out);
	byName.get('twice')(out, 'x');
	const last = append;
	last(out);
	console.log(out);

	const lines = [];
	for (const plugin of plugins) plugin({ lines, name: 'p' });
	console.log(lines);

	const rows = [
		[0, 0],
		[0, 0],
	];
	grid['fill'](rows, 1);
	const set = grid.set;
	set(rows, 1, 0, 5);
	console.log(rows, rows[0][1]);
};
