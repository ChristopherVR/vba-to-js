// Modern JavaScript without types.
const PRICES = { apple: 0.5, pear: 0.75 };
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
class Cart {
	#items = new Map();
	static from(o) {
		const c = new Cart();
		for (const [k, q] of Object.entries(o)) c.add(k, q);
		return c;
	}
	add(name, qty = 1) {
		this.#items.set(name, (this.#items.get(name) ?? 0) + qty);
		return this;
	}
	get total() {
		return sum([...this.#items].map(([n, q]) => (PRICES[n] ?? 0) * q));
	}
	get size() {
		return this.#items.size;
	}
	*[Symbol.iterator]() {
		for (const [name, qty] of this.#items) yield { name, qty };
	}
	toJSON() {
		return Object.fromEntries(this.#items);
	}
}
function* ids(prefix, n = 2) {
	for (let i = 1; i <= n; i++) yield `${prefix}-${i}`;
}
const pipe =
	(...fns) =>
	(x) =>
		fns.reduce((v, f) => f(v), x);
exports.main = () => {
	const c = Cart.from({ apple: 4, pear: 2 });
	c.add('apple').add('kiwi', 3);
	console.log(c.total, c.size, JSON.stringify(c));
	for (const { name, qty } of c) console.log(`${name.padEnd(6)}|${String(qty).padStart(3)}`);
	console.log([...ids('x'), ...ids('y', 1)]);
	console.log(
		pipe(
			(x) => x + 1,
			(x) => x * 2,
			String,
		)(4),
	);
	const { a, ...rest } = { a: 1, b: 2, c: [3] };
	console.log(a, rest);
	const [first, , third = 'z'] = ['p', 'q'];
	console.log(first, third);
	const users = [
		{ n: 'B', age: 3 },
		{ n: 'A', age: 3 },
		{ n: 'C', age: 1 },
	];
	users.sort((x, y) => x.age - y.age || x.n.localeCompare(y.n));
	console.log(users.map((u) => u.n).join(''));
	console.log(
		users.find((u) => u.age > 5)?.n ?? 'nobody',
		users.some((u) => u.n === 'A'),
	);
};
