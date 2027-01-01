// Objects as numbers: what `valueOf` of their class gives, for `+x`, `Number(x)`, `isNaN(+x)` and `this`.
class Money {
	static readonly rates: Readonly<Record<string, number>> = { USD: 1, EUR: 1.25, GBP: 1.5 };
	private constructor(
		readonly cents: bigint,
		readonly cur: string,
	) {}
	static of(n: number | string, cur = 'USD'): Money {
		const [whole = '0', part = ''] = String(n).split('.');
		return new Money(BigInt(whole + part.padEnd(2, '0').slice(0, 2)), cur);
	}
	plus(o: Money): Money {
		if (o.cur !== this.cur) o = o.to(this.cur);
		return new Money(this.cents + o.cents, this.cur);
	}
	to(cur: string): Money {
		const rate = Money.rates[this.cur]! / Money.rates[cur]!;
		return new Money(BigInt(Math.round(Number(this.cents) * rate)), cur);
	}
	half(): number {
		return +this / 2;
	}
	bigger(o: Money): boolean {
		return this > o;
	}
	toString(): string {
		const s = this.cents.toString().padStart(3, '0');
		return `${this.cur} ${s.slice(0, -2)}.${s.slice(-2)}`;
	}
	valueOf(): number {
		return Number(this.cents) / 100;
	}
	toJSON() {
		return { amount: +this, cur: this.cur };
	}
}

export function main(): void {
	const a = Money.of('1234.5');
	const b = Money.of(10, 'EUR');
	console.log(`${a}`, `${a.plus(b)}`, `${b.to('GBP')}`);
	console.log(a > b, +b, Number(b), isNaN(+a), isNaN(Number(b)), -b, a.half(), b.bigger(a));
	console.log(Math.max(+a, +b), Math.round(Number(b) / 3));
	console.log(JSON.stringify({ a, list: [b] }));
	const sorted = [Money.of(3), Money.of(1), Money.of(2)].sort((x, y) => +x - +y);
	console.log(sorted.join(' | '));
}
