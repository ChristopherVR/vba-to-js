import { Money, type Currency } from './money';
export interface Line {
	readonly sku: string;
	qty: number;
	price: Money;
	discount?: number;
}
export type Status =
	| { kind: 'draft' }
	| { kind: 'sent'; on: string }
	| { kind: 'paid'; on: string; by: 'card' | 'cash' };
export class Invoice {
	readonly #lines: Line[] = [];
	status: Status = { kind: 'draft' };
	constructor(
		readonly id: number,
		private readonly currency: Currency,
		private readonly vat = 0.2,
	) {}
	add(...lines: Line[]): this {
		if (this.status.kind !== 'draft') throw new Error(`Invoice ${this.id} is ${this.status.kind}`);
		for (const line of lines) {
			const old = this.#lines.find((l) => l.sku === line.sku && l.discount === line.discount);
			if (old) old.qty += line.qty;
			else this.#lines.push({ ...line });
		}
		return this;
	}
	get net(): Money {
		return this.#lines.reduce(
			(t, { qty, price, discount = 0 }) => t.plus(price.times(qty * (1 - discount))),
			Money.zero(this.currency),
		);
	}
	get tax() {
		return this.net.times(this.vat);
	}
	get total() {
		return this.net.plus(this.tax);
	}
	get size() {
		return this.#lines.length;
	}
	send(on: string) {
		this.status = { kind: 'sent', on };
		return this;
	}
	pay(on: string, by: 'card' | 'cash' = 'card') {
		if (this.status.kind !== 'sent') throw new Error('not sent');
		this.status = { ...this.status, kind: 'paid', on, by };
	}
	describe(): string {
		const s = this.status;
		switch (s.kind) {
			case 'draft':
				return 'draft';
			case 'sent':
				return `sent ${s.on}`;
			case 'paid':
				return `paid ${s.on} by ${s.by}`;
			default: {
				const never: never = s;
				return never;
			}
		}
	}
	*rows(): Generator<readonly [string, string]> {
		for (const { sku, qty, price, discount } of this.#lines)
			yield [
				`${qty} x ${sku}${discount ? ` (-${discount * 100}%)` : ''}`,
				String(price.times(qty * (1 - (discount ?? 0)))),
			] as const;
		yield ['total', `${this.total}`];
	}
}
