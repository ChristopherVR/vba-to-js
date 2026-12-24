// Decorators that keep things, catch errors, use private and static members, and extend classes.
class DbError extends Error { constructor(m: string, readonly inner: string) { super(m); } }
const handlers: { name: string; order: number }[] = [];
const PREFIX = 'on';
function handles(options: { order?: number; quiet: boolean }) {
	const { quiet } = options;
	return function (_t: unknown, context: ClassMethodDecoratorContext) {
		if (!quiet) handlers.push({ name: PREFIX + String(context.name), order: options.order ?? 0 });
	};
}
function catches({ fallback, retries = 1 }: { fallback: number; retries?: number }) {
	return (target: (this: any, ...args: any[]) => number, { name }: { name: string | symbol }) => {
		function describe(e: unknown): string { return `${String(name)} failed: ${(e as Error).message}`; }
		return function (this: any, ...args: any[]): number {
			for (let i = 0; i <= retries; i++) {
				try { return target.call(this, ...args); }
				catch (e) { console.log(describe(e), i); }
			}
			return fallback;
		};
	};
}
function guard(target: (this: Account, amount: number) => number, _c: unknown) {
	return function (this: Account, amount: number): number {
		if (amount < 0) throw new DbError('negative', String(amount));
		return target.call(this, amount);
	};
}
function init(_v: unknown, context: ClassMethodDecoratorContext) {
	context.addInitializer(function (this: any) { console.log('ready ' + String(context.name)); });
}
function tag(name: string) { return (_: Function, c: ClassDecoratorContext) => { handlers.push({ name: `${name}:${c.name}`, order: 9 }); }; }
class Account {
	log: string[] = [];
	#balance = 0;
	static #count = 0;
	constructor(balance: number) { this.#balance = balance; Account.#count++; }
	@handles({ order: 2, quiet: false }) @guard
	deposit(amount: number): number { this.#balance += amount; return this.#balance; }
	@handles({ quiet: true }) @catches({ fallback: -1 })
	withdraw(amount: number, why = 'none'): number {
		if (amount > this.#balance) throw new Error('too much for ' + why);
		this.#balance -= amount;
		return this.#balance;
	}
	@catches({ fallback: 0, retries: 0 })
	#secret(n: number): number { if (n > 1) throw new Error('secret'); return n; }
	open(n: number): number { return this.#secret(n); }
	@init
	greet(): string { return 'hi'; }
	@catches({ fallback: 7 })
	static count(): number { return Account.#count; }
}
@tag('s') class Savings extends Account {
	@guard override deposit(amount: number): number { return super.deposit(amount) + 0.5; }
}
export function main(): void {
	const a = new Account(10);
	console.log(a.deposit(5), a.withdraw(3), a.withdraw(100, 'rent'), a.withdraw(100));
	try { a.deposit(-1); } catch (e) { console.log(e instanceof DbError ? e.message + e.inner : 'no'); }
	console.log(a.open(1), a.open(2), a.greet(), Account.count());
	console.log(new Savings(1).deposit(1), handlers.map((h) => `${h.name}${h.order}`).join());
}
