// Accounts in an object without a prototype, in cents, with a log to undo.
type Tx = Readonly<{ id: number; from: string; to: string; cents: bigint; at: Date }>;
const fmt = (c: bigint): string => {
	const neg = c < 0n;
	const a = neg ? -c : c;
	return `${neg ? '-' : ''}${a / 100n}.${String(a % 100n).padStart(2, '0')}`;
};
class Bank {
	#next = 1;
	readonly #log: Tx[] = [];
	static readonly FEE = 25n;
	private balances: Record<string, bigint> = Object.create(null) as Record<string, bigint>;
	constructor(private readonly clock: () => Date) {}
	open(name: string, cents = 0n): void {
		if (name in this.balances) throw new Error(`${name} exists`);
		this.balances[name] = cents;
	}
	transfer(from: string, to: string, cents: bigint): Tx {
		const have = this.balances[from];
		if (have === undefined || this.balances[to] === undefined)
			throw new ReferenceError(`unknown ${have === undefined ? from : to}`);
		if (have < cents + Bank.FEE)
			throw new RangeError(`${from} is short of ${fmt(cents + Bank.FEE - have)}`);
		this.balances[from]! -= cents + Bank.FEE;
		this.balances[to]! += cents;
		const tx: Tx = Object.freeze({ id: this.#next++, from, to, cents, at: this.clock() });
		this.#log.push(tx);
		return tx;
	}
	undo(): boolean {
		const t = this.#log.pop();
		if (!t) return false;
		this.balances[t.from]! += t.cents;
		this.balances[t.to]! -= t.cents;
		return true;
	}
	statement(name: string): string[] {
		return this.#log
			.filter(({ from, to }) => from === name || to === name)
			.map(
				(t) =>
					`${t.at.toISOString().slice(0, 10)} ${t.from === name ? '-' : '+'}${fmt(t.cents)} ${t.from === name ? t.to : t.from}`,
			);
	}
	get total(): bigint {
		return Object.values(this.balances).reduce((a, b) => a + b, 0n);
	}
	balance(n: string): string {
		return fmt(this.balances[n] ?? 0n);
	}
}
export function main(): void {
	let day = 0;
	const b = new Bank(() => new Date(Date.UTC(2024, 1, 28 + day++)));
	b.open('ann', 10_000n);
	b.open('bob');
	b.transfer('ann', 'bob', 2_550n);
	b.transfer('bob', 'ann', 1_000n);
	b.transfer('ann', 'bob', 5n);
	for (const act of [
		() => b.transfer('bob', 'ann', 99_999n),
		() => b.transfer('eve', 'ann', 1n),
		() => b.open('ann'),
	])
		try {
			act();
		} catch (e) {
			const { name, message } = e as Error;
			console.log(name, message);
		}
	console.log(b.statement('bob'));
	console.log(
		b.balance('ann'),
		b.balance('bob'),
		b.total,
		b.undo(),
		b.balance('bob'),
		fmt(-5n),
		b.statement('ann').length,
	);
	console.log(
		typeof b.total,
		2n ** 70n,
		BigInt('12') * 3n,
		Number(7n) / 2,
		7n / 2n,
		-7n % 3n,
		5n > 4,
		BigInt(0) ? 'y' : 'n',
	);
}
