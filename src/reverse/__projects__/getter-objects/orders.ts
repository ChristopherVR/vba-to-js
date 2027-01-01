// What Node prints for objects with getters made in different places.
interface Money {
	readonly text: string;
	cents: number;
}
const money = (cents: number): Money => ({
	cents,
	get text() {
		return `$${(cents / 100).toFixed(2)}`;
	},
});
type Line = { sku: string; price: Money; qty: number };
class Order {
	lines: Line[] = [];
	readonly byDay: Record<string, Money> = {};
	add(sku: string, price: Money, qty = 1): Order {
		this.lines.push({ sku, price, qty });
		this.byDay[sku] = { cents: 1, text: 'one' };
		return this;
	}
	get total(): Money {
		return money(this.lines.reduce((t, l) => t + l.price.cents * l.qty, 0));
	}
}
const pick = (flag: boolean): Money => (flag ? money(5) : { cents: 0, text: 'free' });
const list: readonly Money[] = [
	pick(true),
	pick(false),
	...[1, 2].map((n) => ({ cents: n, text: 'n' + n })),
];
export function orders(): void {
	const o = new Order().add('a', money(150), 2).add('b', { cents: 99, text: '99c' });
	console.log(
		o.total.text,
		o.lines.map((l) => l.price.text).join(),
		list.map((m) => m.text).join(' '),
		o.byDay.a?.text,
	);
	console.log(JSON.stringify(o.lines[0]));
	const state = {
		n: 1,
		get next() {
			return this.n + 1;
		},
		step() {
			this.n = this.next;
			return this;
		},
	};
	console.log(state.step().step().n, state.next, JSON.stringify(state));
}
