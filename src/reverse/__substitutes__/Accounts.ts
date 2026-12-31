// Abstract classes, methods with fewer parameters, errors of their own and iterators.
abstract class Account {
	static #count = 0;
	static get opened(): number {
		return Account.#count;
	}
	readonly id: string;
	protected balance = 0;
	private moves: { at: number; amount: number }[] = [];
	constructor(readonly owner: string) {
		Account.#count++;
		this.id = `${this.prefix()}-${String(Account.#count).padStart(3, '0')}`;
	}
	protected abstract prefix(): string;
	abstract fee(amount: number): number;
	deposit(n: number): this {
		if (!(n > 0)) throw new RangeError(`bad amount ${n}`);
		this.move(n);
		return this;
	}
	withdraw(n: number): this {
		const total = n + this.fee(n);
		if (total > this.available) throw new NoFunds(this.id, total - this.available);
		this.move(-total);
		return this;
	}
	get available(): number {
		return this.balance;
	}
	protected move(n: number): void {
		this.balance = Math.round((this.balance + n) * 100) / 100;
		this.moves.push({ at: this.moves.length, amount: n });
	}
	*[Symbol.iterator](): IterableIterator<number> {
		for (const m of this.moves) yield m.amount;
	}
	toJSON() {
		return { id: this.id, owner: this.owner, balance: this.balance };
	}
}
class NoFunds extends Error {
	constructor(
		readonly account: string,
		readonly missing: number,
	) {
		super(`${account} is short of ${missing.toFixed(2)}`);
		this.name = 'NoFunds';
	}
}
class Checking extends Account {
	protected prefix(): string {
		return 'CHK';
	}
	constructor(
		owner: string,
		private readonly overdraft = 50,
	) {
		super(owner);
	}
	fee(): number {
		return 0.25;
	}
	override get available(): number {
		return super.available + this.overdraft;
	}
}
class Savings extends Account {
	protected prefix(): string {
		return 'SAV';
	}
	fee(n: number): number {
		return n > 100 ? n * 0.01 : 0;
	}
	accrue(rate: number): number {
		const i = this.balance * rate;
		this.move(i);
		return i;
	}
}
const attempt = <T>(f: () => T): T | string => {
	try {
		return f();
	} catch (e) {
		if (e instanceof NoFunds) return `NF:${e.missing}`;
		if (e instanceof RangeError) return `RE:${e.message}`;
		throw e;
	} finally {
		done++;
	}
};
let done = 0;
export function main(): void {
	const a = new Checking('Ann'),
		b = new Savings('Bob'),
		c = new Checking('Cy', 0);
	a.deposit(100).withdraw(120);
	b.deposit(500).withdraw(200);
	console.log(
		a.available,
		b.available,
		a instanceof Account,
		b instanceof Checking,
		Account.opened,
	);
	console.log(
		attempt(() => a.withdraw(100).id),
		attempt(() => c.deposit(-1).id),
		attempt(() => b.accrue(0.05)),
		attempt(() => c.deposit(5).id),
	);
	console.log(
		[...a],
		[...b].reduce((s, x) => s + x, 0).toFixed(2),
		JSON.stringify([a, b, c]),
		done,
	);
	try {
		c.withdraw(10);
	} catch (e) {
		const err = e as Error;
		console.log(err.name, err.message, `${err}`);
	}
	const all: Account[] = [a, b, c];
	console.log(
		all.filter((x): x is Savings => x instanceof Savings).map((s) => s.owner),
		all.map((x) => x.constructor.name),
	);
}
