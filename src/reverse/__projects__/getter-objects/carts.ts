// Objects of one interface, stored into lists, Maps and fields, one of them with a getter.
interface Item {
	name: string;
	price: number;
	readonly total: number;
}
const all: Item[] = [];
const byName = new Map<string, Item>();
let last: Item | null = null;
class Cart {
	private items: Item[] = [];
	private index: Map<string, Item> = new Map();
	constructor(private extra: Item[]) {}
	add(name: string, price: number): this {
		this.items.push({
			name,
			price,
			get total() {
				return this.price * 2;
			},
		});
		this.extra.unshift({ name, price: 0, total: 1 });
		this.index.set(name, { name, price, total: 5 });
		return this;
	}
	sum(): number {
		return (
			this.items.reduce((t, i) => t + i.total, 0) +
			this.extra.length +
			(this.index.get('a')?.total ?? 0)
		);
	}
}
function track(list: Item[]): void {
	list.push({ name: 'p', price: 9, total: 9 });
}
export function carts(): void {
	const c = new Cart(all).add('a', 2).add('b', 3);
	all.push({ name: 'z', price: 1, total: 7 });
	byName.set('q', { name: 'q', price: 1, total: 3 });
	last = { name: 'l', price: 2, total: 4 };
	track(all);
	console.log(
		c.sum(),
		all.length,
		all.map((i) => i.total).join(),
		byName.get('q')!.total,
		last.total,
	);
	console.log(JSON.stringify(all.slice(0, 1)));
}
