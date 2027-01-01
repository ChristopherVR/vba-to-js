export type Currency = 'EUR' | 'USD' | 'GBP';
export const SYMBOLS: Readonly<Record<Currency, string>> = { EUR: '€', USD: '$', GBP: '£' };
export class Money {
	static readonly zero = (currency: Currency) => new Money(0, currency);
	private constructor(
		readonly cents: number,
		readonly currency: Currency,
	) {}
	static of(amount: number, currency: Currency): Money {
		return new Money(Math.round(amount * 100), currency);
	}
	plus(o: Money): Money {
		this.check(o);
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
	private check(o: Money) {
		if (o.currency !== this.currency) throw new TypeError(`${this.currency} is not ${o.currency}`);
	}
	toString() {
		const sign = this.cents < 0 ? '-' : '';
		const n = Math.abs(this.cents);
		return `${sign}${SYMBOLS[this.currency]}${Math.floor(n / 100)}.${String(n % 100).padStart(2, '0')}`;
	}
}
