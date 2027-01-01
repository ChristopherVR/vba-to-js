// Entities with ids, private methods, accessors, money and errors by class.
abstract class Entity {
	static #next = 1;
	readonly id = Entity.#next++;
	abstract get label(): string;
	toString(): string {
		return `${this.constructor.name}#${this.id}(${this.label})`;
	}
}
class Money {
	static readonly zero = new Money(0, 'EUR');
	private constructor(
		readonly cents: number,
		readonly currency: string,
	) {}
	static of(amount: number, currency = 'EUR'): Money {
		return new Money(Math.round(amount * 100), currency);
	}
	plus(o: Money): Money {
		if (o.currency !== this.currency && o !== Money.zero)
			throw new TypeError(`Cannot add ${o.currency} to ${this.currency}`);
		return new Money(this.cents + o.cents, this.currency);
	}
	times(n: number): Money {
		return new Money(Math.round(this.cents * n), this.currency);
	}
	toString() {
		return `${(this.cents / 100).toFixed(2)} ${this.currency}`;
	}
	toJSON() {
		return { amount: this.cents / 100, currency: this.currency };
	}
}
class Customer extends Entity {
	#email: string;
	constructor(
		public name: string,
		email: string,
	) {
		super();
		this.#email = this.#clean(email);
	}
	#clean(s: string) {
		return s.trim().toLowerCase();
	}
	get email() {
		return this.#email;
	}
	set email(v: string) {
		if (!v.includes('@')) throw new RangeError(`Bad address: ${v}`);
		this.#email = this.#clean(v);
	}
	get label() {
		return `${this.name} <${this.#email}>`;
	}
}
class Order extends Entity {
	readonly lines: { sku: string; qty: number; price: Money }[] = [];
	constructor(
		readonly customer: Customer,
		private readonly discount: (t: Money) => Money = (t) => t,
	) {
		super();
	}
	add(sku: string, qty: number, price: number): this {
		this.lines.push({ sku, qty, price: Money.of(price) });
		return this;
	}
	get total(): Money {
		return this.discount(this.lines.reduce((s, l) => s.plus(l.price.times(l.qty)), Money.zero));
	}
	get label() {
		return `${this.lines.length} lines for ${this.customer.name}`;
	}
}
export function main(): void {
	const ann = new Customer('Ann', ' Ann@Example.org ');
	const o = new Order(ann, (t) => (t.cents > 5000 ? t.times(0.9) : t))
		.add('A', 2, 19.99)
		.add('B', 1, 30.5);
	console.log(`${o}`, String(ann), o.total.toString(), JSON.stringify(o.total));
	try {
		ann.email = 'nope';
	} catch (e) {
		console.log((e as Error).name, (e as Error).message);
	}
	ann.email = 'ANN@new.example';
	console.log(ann.email, o.lines.map(({ sku, qty }) => `${qty}x${sku}`).join('+'));
	try {
		Money.of(1).plus(Money.of(1, 'USD'));
	} catch (e) {
		console.log(e instanceof TypeError, e instanceof RangeError, `${e}`);
	}
	const small = new Order(new Customer('Bo', 'b@x'));
	small.add('C', 3, 1.1);
	console.log([o, small].map(String), small.total + '', o instanceof Entity);
}
