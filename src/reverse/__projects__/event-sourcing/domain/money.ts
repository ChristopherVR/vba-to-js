export class Money {
	private constructor(
		private readonly cents: number,
		readonly currency: Currency,
	) {}
	static of(amount: number, currency: Currency = 'EUR'): Money {
		return new Money(Math.round(amount * 100), currency);
	}
	static zero(c: Currency): Money {
		return new Money(0, c);
	}
	plus(o: Money): Money {
		this.same(o);
		return new Money(this.cents + o.cents, this.currency);
	}
	times(n: number): Money {
		return new Money(Math.round(this.cents * n), this.currency);
	}
	split(parts: number): Money[] {
		const base = Math.floor(this.cents / parts),
			left = this.cents - base * parts;
		return Array.from(
			{ length: parts },
			(_, i) => new Money(base + (i < left ? 1 : 0), this.currency),
		);
	}
	equals(o: Money): boolean {
		return this.cents === o.cents && this.currency === o.currency;
	}
	toJSON(): { amount: string; currency: Currency } {
		return { amount: (this.cents / 100).toFixed(2), currency: this.currency };
	}
	toString(): string {
		return `${(this.cents / 100).toFixed(2)} ${this.currency}`;
	}
	private same(o: Money): void {
		if (o.currency !== this.currency) throw new CurrencyError(this.currency, o.currency);
	}
}
export type Currency = 'EUR' | 'USD';
export class CurrencyError extends Error {
	constructor(
		readonly left: Currency,
		readonly right: Currency,
	) {
		super(`${left} is not ${right}`);
		this.name = 'CurrencyError';
	}
}
