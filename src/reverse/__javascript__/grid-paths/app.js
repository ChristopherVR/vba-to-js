const { Grid } = require('./grid');
function solve(g) {
	const all = [...g];
	const start = all.find((c) => c.v === 'S'),
		end = all.find((c) => c.v === 'E');
	const key = ({ x, y }) => `${x},${y}`;
	const from = new Map([[key(start), null]]);
	const queue = [start];
	while (queue.length) {
		const at = queue.shift();
		if (at.x === end.x && at.y === end.y) break;
		for (const p of g.near(at.x, at.y))
			if (g.get(p.x, p.y) !== '#' && !from.has(key(p))) {
				from.set(key(p), at);
				queue.push(p);
			}
	}
	const path = [];
	for (let at = end; at; at = from.get(key(at))) path.unshift(at);
	return path;
}
exports.main = () => {
	const g = Grid.from(`S.#.
    ..#E
    #...`);
	const path = solve(g);
	console.log(path.length, path.map(({ x, y }) => x + ':' + y).join(' '));
	for (const { x, y } of path.slice(1, -1)) g.set(x, y, '*');
	console.log(`${g}`);
	console.log(
		[...g].filter((c) => c.v === '#').length,
		g.get(9, 9),
		new Grid(2, 1, 0).set(1, 0, 7).cells,
	);
};
