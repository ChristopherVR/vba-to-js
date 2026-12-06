// A class beside other declarations, with a constructor, field values, accessors and a Map.
export function main(): void {
	const a = new Account('Ann', 10);
	a.deposit(5);
	a.owner = 'Anna';
	console.log(a.owner, a.balance);
	try {
		a.deposit(-1);
	} catch (e) {
		console.log('refused:', (e as Error).message);
	}
	const t = new Tally();
	t.add('x');
	t.add('y');
	t.add('x');
	console.log(t.count('x'), t.count('y'), t.count('z'), t.size);
	console.log(a instanceof Account, describe(a));
}

function describe(a: Account): string {
	return `${a.owner} has ${a.balance}`;
}

class Account {
	private history: number[] = [];
	private name: string;

	constructor(
		owner: string,
		private amount: number,
	) {
		this.name = owner;
	}

	get owner(): string {
		return this.name;
	}

	set owner(value: string) {
		this.name = value;
	}

	get balance(): number {
		return this.amount;
	}

	deposit(n: number): void {
		if (n <= 0) throw new Error('amount must be positive');
		this.amount += n;
		this.history.push(n);
	}
}

class Tally {
	private counts = new Map<string, number>();

	add(key: string): void {
		this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
	}

	count(key: string): number {
		return this.counts.get(key) ?? 0;
	}

	get size(): number {
		return this.counts.size;
	}
}
