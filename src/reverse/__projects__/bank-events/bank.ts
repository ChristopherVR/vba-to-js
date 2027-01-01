import { Emitter } from './events';
export interface BankEvents extends Record<string, unknown> {
	moved: { from: string; to: string; amount: number };
	refused: string;
}
export class InsufficientFunds extends Error {
	readonly code = 'FUNDS';
	constructor(
		readonly account: string,
		readonly missing: number,
	) {
		super(`${account} lacks ${missing}`);
		this.name = 'InsufficientFunds';
	}
}
export abstract class Account {
	private static next = 1;
	readonly id: string;
	protected constructor(
		prefix: string,
		protected balance: number,
	) {
		this.id = `${prefix}${Account.next++}`;
	}
	protected abstract limit(): number;
	get available() {
		return this.balance + this.limit();
	}
	withdraw(n: number) {
		if (n > this.available) throw new InsufficientFunds(this.id, n - this.available);
		this.balance -= n;
	}
	deposit(n: number) {
		this.balance += n;
	}
	toString() {
		return `${this.id}:${this.balance}`;
	}
}
export class Savings extends Account {
	constructor(
		b = 0,
		private readonly rate = 0.05,
	) {
		super('S', b);
	}
	protected limit() {
		return 0;
	}
	accrue() {
		this.deposit(Math.round(this.balance * this.rate));
	}
}
export class Checking extends Account {
	constructor(
		b = 0,
		private readonly overdraft = 50,
	) {
		super('C', b);
	}
	protected limit() {
		return this.overdraft;
	}
	override withdraw(n: number) {
		super.withdraw(n);
		if (this.balance < 0) this.balance -= 1;
	}
}
export class Bank extends Emitter<BankEvents> {
	private readonly accounts = new Map<string, Account>();
	open<A extends Account>(a: A): A {
		this.accounts.set(a.id, a);
		return a;
	}
	move(from: string, to: string, amount: number): boolean {
		const a = this.accounts.get(from),
			b = this.accounts.get(to);
		if (!a || !b) {
			this.emit('refused', `no ${!a ? from : to}`);
			return false;
		}
		try {
			a.withdraw(amount);
			b.deposit(amount);
			this.emit('moved', { from, to, amount });
			return true;
		} catch (e) {
			if (!(e instanceof InsufficientFunds)) throw e;
			this.emit('refused', `${e.name}/${e.code}: ${e.message}`);
			return false;
		} finally {
			this.count++;
		}
	}
	count = 0;
	*[Symbol.iterator]() {
		yield* this.accounts.values();
	}
}
