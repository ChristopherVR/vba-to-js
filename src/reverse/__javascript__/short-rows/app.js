// Rows that are shorter than what takes them apart, lists that may be null, and copies with setters.
function locate(grid, wanted) {
	let at = null;
	search: for (let r = 0; r < grid.length; r++)
		for (let c = 0; c < grid[r].length; c++)
			if (grid[r][c] === wanted) {
				at = [r, c];
				break search;
			}
	return at;
}

const labels = (rows) =>
	rows.map((row) => {
		const [name, count = 1, ...rest] = row;
		return `${name}x${count}+${rest.length}`;
	});
const pair = ([key, value]) => `${key}=${value}`;

const cart = {
	items: [],
	rate: 0.2,
	get net() {
		return this.items.reduce((sum, [price, count]) => sum + price * count, 0);
	},
	get total() {
		return +(this.net * (1 + this.rate)).toFixed(2);
	},
	set tax(value) {
		if (value > 1) value /= 100;
		this.rate = value;
	},
	add(price, count = 1) {
		this.items.push([price, count]);
		return this;
	},
};

exports.main = function () {
	const grid = [[1, 2], [3], []];
	const found = locate(grid, 3);
	console.log(found, locate(grid, 9), found && found.length, locate(grid, 9) === null);
	console.log(labels([['a', 2, 'x', 'y'], ['b'], ['c', undefined, 0]]).join(' '));
	console.log([['k', 1], ['only']].map(pair).join());
	for (const [name, note] of [['x', 'n'], ['y']]) console.log(name, note);
	cart.add(9.99, 3).add(5);
	cart.tax = 10;
	const copy = { ...cart };
	cart.tax = 0;
	console.log(cart.net, cart.total, copy.total, Object.keys(copy).join());
};
