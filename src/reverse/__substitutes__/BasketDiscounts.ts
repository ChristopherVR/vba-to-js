// Rest parameters of methods after optional ones, and discounts made by arrows.
type Money = number;
interface Discount {
	readonly label: string;
	applies(b: Basket): boolean;
	amount(b: Basket): Money;
}
interface Line {
	sku: string;
	qty: number;
	price: Money;
	tags?: string[];
}
class Basket {
	readonly #lines = new Map<string, Line>();
	constructor(private readonly discounts: readonly Discount[] = []) {}
	add(sku: string, price: Money, qty = 1, ...tags: string[]): Basket {
		const have = this.#lines.get(sku);
		if (have) have.qty += qty;
		else this.#lines.set(sku, { sku, qty, price, tags });
		return this;
	}
	remove(sku: string): boolean {
		return this.#lines.delete(sku);
	}
	get lines(): Line[] {
		return [...this.#lines.values()];
	}
	get subtotal(): Money {
		return this.lines.reduce((s, l) => s + l.qty * l.price, 0);
	}
	get total(): Money {
		return this.discounts
			.filter((d) => d.applies(this))
			.reduce((s, d) => s - d.amount(this), this.subtotal);
	}
}
const percent = (pct: number, over: Money): Discount => ({
	label: `${pct}% over ${over}`,
	applies: (b) => b.subtotal > over,
	amount: (b) => Math.round(b.subtotal * pct) / 100,
});
class Tagged implements Discount {
	constructor(
		private tag: string,
		private off: Money,
	) {}
	get label() {
		return `tag:${this.tag}`;
	}
	applies(b: Basket) {
		return b.lines.some((l) => l.tags?.includes(this.tag));
	}
	amount(b: Basket) {
		return b.lines.filter((l) => l.tags?.includes(this.tag)).length * this.off;
	}
}
export function main(): void {
	rests();
	const all = [percent(10, 50), new Tagged('sale', 2)];
	const b = new Basket(all)
		.add('A', 20, 2)
		.add('B', 7.5, 1, 'sale')
		.add('A', 20)
		.add('C', 1, 3, 'sale', 'new');
	console.log(
		b.subtotal,
		b.total,
		b.lines.length,
		all.map((d) => d.label),
	);
	console.log(
		b.remove('A'),
		b.remove('A'),
		b.total,
		b.lines.map(({ sku, qty }) => `${sku}x${qty}`).join(),
	);
	const byTag = b.lines.flatMap((l) => (l.tags ?? []).map((t) => [t, l.sku] as const));
	const idx: Record<string, string[]> = {};
	for (const [t, s] of byTag) (idx[t] ??= []).push(s);
	console.log(
		idx,
		Object.entries(idx).map(([k, v]) => k + v.length),
	);
}

class Notes {
	private kept: unknown[] = [];
	add(...parts: unknown[]) {
		this.kept.push(...parts);
		return this.kept.length;
	}
	all(...parts: number[]) {
		return this.add(...parts, 'end');
	}
}
function each(f: (...a: number[]) => void) {
	f(1, 2);
	f();
}
export function rests(): void {
	const n = new Notes();
	const xs = [1, 2, 3];
	console.log(n.add(...xs), n.add('a', true), n.add(), n.all(4, 5));
	each((...z) => console.log(z, z.length));
}
