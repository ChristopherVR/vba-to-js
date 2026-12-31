// Accessors that give a list, of a class and through an interface, and names that Excel refuses.
interface Item {
	price: number;
	tags: string[];
}

interface HasRows {
	readonly rows: Item[];
	find(price: number): Item | undefined;
}

class Cart implements HasRows {
	private items: Item[] = [
		{ price: 1, tags: ['a'] },
		{ price: 3, tags: [] },
	];

	get rows(): Item[] {
		return this.items;
	}
	set rows(v: Item[]) {
		this.items = v;
	}
	get total(): number {
		return this.rows.reduce((s, { price }) => s + price, 0);
	}
	get byPrice(): Map<number, Item> {
		return new Map(this.items.map((i) => [i.price, i]));
	}
	find(price: number): Item | undefined {
		return this.rows.find((r) => r.price === price);
	}
	second(): number {
		return this.rows[1]!.price;
	}
}

class Large extends Cart {
	override get rows(): Item[] {
		return super.rows.filter((r) => r.price > 1);
	}
}

function lists(): void {
	const c = new Cart();
	console.log(
		c.total,
		c.second(),
		c.rows[1]!.price,
		c.rows.length,
		c.find(3)?.price,
		c.find(4)?.price,
	);
	for (const r of c.rows) r.price *= 2;
	console.log(
		c.rows.map((r) => r.price),
		c.byPrice.get(6)?.tags.length,
	);
	c.rows = [{ price: 9, tags: ['z'] }];
	const seen: HasRows = c;
	console.log(seen.rows.map((r) => r.price).join(), c.rows[0]!.tags[0], new Large().rows.length);
}

enum Kind {
	Name = 1,
	Error,
	Line,
	Mid,
	Both = Name | Mid,
	Open = 7,
}

enum Open {
	Closed,
	Open,
}

type Result = { ok: true; value: number } | { ok: false; error: string };

function err(error: string): Result {
	return { ok: false, error };
}

const parse = (s: string): Result => (s === '' ? err('empty') : { ok: true, value: s.length });

function names(): void {
	const k: Kind = Kind.Error;
	console.log(Kind.Name, k, Kind[2], Kind[Kind.Mid], Kind.Both, Kind.Open, Open.Open);
	for (const s of ['ab', '']) {
		const r = parse(s);
		console.log(r.ok ? r.value : r.error);
	}
}

function falls(n: number): void {
	switch (true) {
		case n > 100:
			console.log('big');
			break;
		// @ts-expect-error falling through is what this case is for
		case n > 1:
			console.log('small');
		default:
			console.log('any');
	}
}

export function main(): void {
	lists();
	names();
	falls(200);
	falls(5);
	falls(0);
}
