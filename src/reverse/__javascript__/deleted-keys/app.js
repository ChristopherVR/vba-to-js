// Objects that are printed beside tests and deletes of their keys, and iterable objects that are copied.
const stock = {
	items: {},
	add(name, count = 1) {
		this.items[name] = (this.items[name] || 0) + count;
		return this;
	},
	total() {
		return Object.values(this.items).reduce((a, b) => a + b, 0);
	},
};
class Point {
	constructor(x = 0, y = 0) {
		this.x = x;
		this.y = y;
	}
	*[Symbol.iterator]() {
		yield this.x;
		yield this.y;
	}
	with(changes) {
		return Object.assign(new Point(this.x, this.y), changes);
	}
}
exports.main = function () {
	stock.add('a').add('b', 3).add('a');
	console.log(
		stock.total(),
		stock.items,
		'a' in stock.items,
		delete stock.items.a,
		'a' in stock.items,
	);
	const moved = new Point(1, 2).with({ y: 5 });
	console.log([...moved], Math.max(...moved));
	for (const n of moved) console.log(n);
};
