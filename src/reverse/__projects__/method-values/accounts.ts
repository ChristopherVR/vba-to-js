class Account {
	#bal = 0;
	private log: string[] = [];
	deposit(n: number): this {
		this.#bal += n;
		this.log.push('d' + n);
		return this;
	}
	withdraw(n: number): this {
		if (n > this.#bal) throw new RangeError('low ' + this.#bal);
		this.#bal -= n;
		this.log.push('w' + n);
		return this;
	}
	balance(): number {
		return this.#bal;
	}
	history(): readonly string[] {
		return this.log;
	}
}
type Step = ['deposit' | 'withdraw', number];
export function accounts(): void {
	const a = new Account();
	const steps: Step[] = [
		['deposit', 50],
		['withdraw', 20],
		['withdraw', 99],
	];
	for (const [m, n] of steps) {
		try {
			a[m](n);
		} catch (e) {
			console.log(m, (e as Error).message);
		}
	}
	console.log(a.balance(), a.history().join());
	const act = { kind: 'deposit' as const, n: 5 };
	console.log(a[act.kind](act.n).balance());
	const safe =
		<A extends unknown[], R>(f: (...a: A) => R) =>
		(...x: A): R | string => {
			try {
				return f(...x);
			} catch (e) {
				return String(e);
			}
		};
	const w = safe(a.withdraw.bind(a));
	console.log(w(1000));
	console.log((w(5) as Account).balance());
}
