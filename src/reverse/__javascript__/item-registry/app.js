// Inventory report with Date, sort, reduce and a class registry
const registry = {};
const register = (name, cls) => {
	registry[name] = cls;
};
class Item {
	constructor(data) {
		Object.assign(this, data);
	}
	value() {
		return this.qty * this.price;
	}
	label() {
		return `${this.sku}:${this.qty}`;
	}
}
class Bulk extends Item {
	value() {
		return super.value() * 0.9;
	}
}
register('item', Item);
register('bulk', Bulk);
const make = ({ kind = 'item', ...data }) => new registry[kind](data);
const by =
	(key, dir = 1) =>
	(a, b) =>
		(a[key] > b[key] ? 1 : a[key] < b[key] ? -1 : 0) * dir;
const fmt = (n) => n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
exports.main = () => {
	const items = [
		{ sku: 'B1', qty: 100, price: 12.5, kind: 'bulk' },
		{ sku: 'A2', qty: 3, price: 4 },
		{ sku: 'C3', qty: 0, price: 9 },
	].map(make);
	items.sort(by('sku')).forEach((i) => console.log(i.label(), fmt(i.value()), i instanceof Bulk));
	const total = items.reduce((t, i) => t + i.value(), 0);
	console.log(fmt(total * 1000));
	const groups = new Map();
	for (const i of items) {
		const k = i.qty > 10 ? 'many' : i.qty ? 'few' : 'none';
		if (!groups.has(k)) groups.set(k, []);
		groups.get(k).push(i.sku);
	}
	console.log(
		[...groups.keys()]
			.sort()
			.map((k) => `${k}=${groups.get(k).join('+')}`)
			.join(' '),
	);
	const d = new Date(2024, 1, 28);
	const days = [];
	for (let n = 0; n < 3; n++) {
		days.push(`${d.getMonth() + 1}/${d.getDate()}`);
		d.setDate(d.getDate() + 1);
	}
	console.log(days.join(' '));
};
