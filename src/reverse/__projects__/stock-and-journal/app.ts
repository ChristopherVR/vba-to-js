// An inventory with reservations, reports and undo.
type Sku = string & { readonly __brand?: 'sku' };
interface Line {
	sku: Sku;
	qty: number;
	price: number;
}
enum Level {
	Out,
	Low,
	Ok,
}
const enum Mode {
	Add = 'add',
	Take = 'take',
}
class StockError extends Error {
	static count = 0;
	constructor(
		public readonly sku: Sku,
		public readonly missing: number,
	) {
		super(`${sku}: ${missing} missing`);
		StockError.count++;
	}
}
class Inventory {
	private readonly lines = new Map<Sku, Line>();
	private readonly journal: { mode: Mode; sku: Sku; qty: number }[] = [];
	static from(rows: readonly (readonly [Sku, number, number])[]) {
		const inv = new Inventory();
		for (const [sku, qty, price] of rows) inv.lines.set(sku, { sku, qty, price });
		return inv;
	}
	take(sku: Sku, qty = 1) {
		const l = this.lines.get(sku);
		const have = l?.qty ?? 0;
		if (!l || have < qty) throw new StockError(sku, qty - have);
		l.qty -= qty;
		this.journal.push({ mode: Mode.Take, sku, qty });
		return this;
	}
	add(sku: Sku, qty: number, price?: number) {
		const l = this.lines.get(sku) ?? { sku, qty: 0, price: price ?? 0 };
		this.lines.set(sku, { ...l, qty: l.qty + qty, price: price ?? l.price });
		this.journal.push({ mode: Mode.Add, sku, qty });
		return this;
	}
	undo() {
		const last = this.journal.pop();
		if (!last) return false;
		const l = this.lines.get(last.sku)!;
		l.qty += last.mode === Mode.Take ? last.qty : -last.qty;
		return true;
	}
	level(sku: Sku): Level {
		const q = this.lines.get(sku)?.qty ?? 0;
		return q === 0 ? Level.Out : q < 5 ? Level.Low : Level.Ok;
	}
	get total() {
		let t = 0;
		this.lines.forEach((l) => (t += l.qty * l.price));
		return +t.toFixed(2);
	}
	*[Symbol.iterator]() {
		for (const l of [...this.lines.values()].sort((a, b) => (a.sku < b.sku ? -1 : 1))) yield l;
	}
	report() {
		return [...this].map(
			({ sku, qty, price }) =>
				`${sku.padEnd(6)}|${String(qty).padStart(4)}|${price.toFixed(2).padStart(8)}`,
		);
	}
}
export function main(): void {
	const inv = Inventory.from([
		['nut', 10, 0.25],
		['bolt', 4, 1.5],
	]);
	console.log(
		inv.take('nut', 3).add('cog', 2, 9.99).total,
		Level[inv.level('bolt')],
		inv.level('none') === Level.Out,
	);
	console.log(inv.report().join('\n'));
	for (const [s, q] of [
		['bolt', 9],
		['gear', 1],
	] as const)
		try {
			inv.take(s, q);
		} catch (e) {
			if (!(e instanceof StockError)) throw e;
			console.log(e.message, e.missing, StockError.count);
		}
	let n = 0;
	while (inv.undo()) n++;
	console.log(
		n,
		inv.total,
		[...inv].map((l) => l.qty),
	);
	const { nut, ...rest } = Object.fromEntries([...inv].map((l) => [l.sku, l.qty]));
	console.log(nut, rest);
}
