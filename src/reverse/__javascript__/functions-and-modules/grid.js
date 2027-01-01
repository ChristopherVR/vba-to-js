const grid = Array.from({ length: 5 }, () => Array(5).fill(0));
[
	[1, 2],
	[2, 2],
	[3, 2],
].forEach(([r, c]) => {
	grid[r][c] = 1;
});
const step = (g) =>
	g.map((row, r) =>
		row.map((v, c) => {
			let n = 0;
			for (let i = -1; i <= 1; i++)
				for (let j = -1; j <= 1; j++) if ((i || j) && g[r + i]?.[c + j]) n++;
			return +(n === 3 || (v && n === 2));
		}),
	);
exports.show = function () {
	console.log(
		step(grid)
			.map((r) => r.map((v) => (v ? '#' : '.')).join(''))
			.join('|'),
		step(step(grid)).flat().filter(Boolean).length,
	);
};
