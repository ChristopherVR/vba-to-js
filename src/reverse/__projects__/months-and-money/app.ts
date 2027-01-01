// Dates, money and a calendar.
const DAY = 86_400_000;
const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const iso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const addMonths = (d: Date, n: number) => {
	const r = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
	const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
	r.setUTCDate(Math.min(d.getUTCDate(), last));
	return r;
};
class Money {
	private constructor(
		readonly cents: number,
		readonly cur: string,
	) {}
	static of(v: number, cur = 'USD') {
		return new Money(Math.round(v * 100), cur);
	}
	static readonly zero = Money.of(0);
	plus(o: Money) {
		if (o.cur !== this.cur) throw new TypeError(`${this.cur} + ${o.cur}`);
		return new Money(this.cents + o.cents, this.cur);
	}
	split(n: number) {
		const q = Math.trunc(this.cents / n);
		let rest = this.cents - q * n;
		return Array.from({ length: n }, () => new Money(q + (rest-- > 0 ? 1 : 0), this.cur));
	}
	toString() {
		const s = pad(Math.abs(this.cents), 3);
		return `${this.cents < 0 ? '-' : ''}${s.slice(0, -2).replace(/\B(?=(\d{3})+$)/g, ',')}.${s.slice(-2)} ${this.cur}`;
	}
}
function* weeks(y: number, m: number) {
	const first = new Date(Date.UTC(y, m - 1, 1));
	let t = first.getTime() - ((first.getUTCDay() + 6) % 7) * DAY;
	do {
		yield Array.from({ length: 7 }, (_, i) => new Date(t + i * DAY))
			.map((d) => (d.getUTCMonth() === m - 1 ? pad(d.getUTCDate()).replace(/^0/, ' ') : '  '))
			.join(' ');
		t += 7 * DAY;
	} while (new Date(t).getUTCMonth() === m - 1);
}
export function main(): void {
	const d = new Date(Date.UTC(2024, 0, 31));
	console.log([1, 2, 13, -2].map((n) => iso(addMonths(d, n))));
	console.log([...weeks(2024, 2)].join('\n'));
	console.log(
		`${Money.of(1234567.891)}`,
		`${Money.of(-0.05)}`,
		Money.of(10).split(3).map(String),
		`${[1.1, 2.2].map((x) => Money.of(x)).reduce((a, b) => a.plus(b), Money.zero)}`,
	);
	try {
		Money.of(1).plus(Money.of(1, 'EUR'));
	} catch (e) {
		console.log(`${e}`);
	}
	const ev = [
		{ at: '2024-03-10', n: 2 },
		{ at: '2024-01-05', n: 1 },
	].sort((a, b) => a.at.localeCompare(b.at));
	const gap = (Date.parse(ev[1]!.at) - Date.parse(ev[0]!.at)) / DAY;
	console.log(gap, iso(new Date('2024-02-29T23:59:59Z')), new Date(0).toISOString());
}
