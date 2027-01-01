// Inventory with units, reorder rules and a report.
enum Unit {
	Each = 'ea',
	Box = 'bx',
}
interface Item {
	sku: string;
	unit: Unit;
	qty: number;
	min?: number;
	tags: string[];
}
type Change =
	| { kind: 'in' | 'out'; sku: string; n: number }
	| { kind: 'tag'; sku: string; tag: string };
class OutOfStock extends Error {
	constructor(
		readonly sku: string,
		readonly short: number,
	) {
		super(`${sku} short by ${short}`);
		this.name = 'OutOfStock';
	}
}
class Inventory {
	#items = new Map<string, Item>();
	readonly errors: OutOfStock[] = [];
	add(i: Omit<Item, 'tags'> & { tags?: string[] }): this {
		this.#items.set(i.sku, { ...i, tags: i.tags ?? [] });
		return this;
	}
	apply(...cs: Change[]): number {
		let ok = 0;
		for (const c of cs) {
			const it = this.#items.get(c.sku);
			if (!it) continue;
			try {
				switch (c.kind) {
					case 'in':
						it.qty += c.n;
						break;
					case 'out':
						if (it.qty < c.n) throw new OutOfStock(c.sku, c.n - it.qty);
						it.qty -= c.n;
						break;
					case 'tag':
						it.tags.includes(c.tag) || it.tags.push(c.tag);
						break;
					default: {
						const x: never = c;
						throw x;
					}
				}
				ok++;
			} catch (e) {
				if (!(e instanceof OutOfStock)) throw e;
				this.errors.push(e);
			}
		}
		return ok;
	}
	*low(): Generator<readonly [string, number]> {
		for (const { sku, qty, min = 0 } of this.#items.values()) if (qty < min) yield [sku, min - qty];
	}
	get byTag(): Record<string, string[]> {
		const o: Record<string, string[]> = {};
		for (const [k, v] of this.#items) for (const t of v.tags) (o[t] ??= []).push(k);
		return o;
	}
	total(u?: Unit) {
		return [...this.#items.values()].reduce(
			(n, i) => n + (u === undefined || i.unit === u ? i.qty : 0),
			0,
		);
	}
}
export function main(): void {
	const inv = new Inventory()
		.add({ sku: 'A1', unit: Unit.Each, qty: 4, min: 5 })
		.add({ sku: 'B2', unit: Unit.Box, qty: 2, tags: ['big'] });
	console.log(
		inv.apply(
			{ kind: 'out', sku: 'A1', n: 1 },
			{ kind: 'out', sku: 'B2', n: 5 },
			{ kind: 'tag', sku: 'A1', tag: 'big' },
			{ kind: 'tag', sku: 'A1', tag: 'big' },
			{ kind: 'in', sku: 'zz', n: 1 },
		),
	);
	console.log([...inv.low()], inv.byTag, inv.total(), inv.total(Unit.Box));
	for (const { name, message, short } of inv.errors) console.log(name, message, short * 2);
}
