// Dates, money and reports with Intl-free formatting; records, enums and discriminated unions.
enum Status {
	Draft,
	Sent = 5,
	Paid,
	Void = 'void' as any,
}
type Line = readonly [sku: string, qty: number, price: number];
interface Invoice {
	no: string;
	status: Status;
	lines: Line[];
	due: Date;
	notes?: string;
}
type Ev = { kind: 'pay'; amount: number } | { kind: 'void'; why: string } | { kind: 'send' };
const cents = (n: number): number => Math.round(n * 100);
const money = (c: number): string => {
	const s = Math.abs(c).toString().padStart(3, '0');
	const w = s.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
	return `${c < 0 ? '-' : ''}${w}.${s.slice(-2)}`;
};
const total = (i: Invoice): number => i.lines.reduce((t, [, q, p]) => t + q * cents(p), 0);
function apply(i: Invoice, e: Ev): Invoice {
	switch (e.kind) {
		case 'send':
			return { ...i, status: Status.Sent };
		case 'pay':
			if (e.amount < total(i)) throw new RangeError(`short by ${money(total(i) - e.amount)}`);
			return { ...i, status: Status.Paid };
		case 'void':
			return { ...i, status: Status.Void, notes: [i.notes, e.why].filter(Boolean).join('; ') };
	}
}
const iso = (d: Date): string => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number): Date => {
	const x = new Date(d.getTime());
	x.setUTCDate(x.getUTCDate() + n);
	return x;
};
export function main(): void {
	const start = new Date(Date.UTC(2024, 1, 27));
	let inv: Invoice = {
		no: 'I-7',
		status: Status.Draft,
		lines: [
			['bolt', 1200, 0.35],
			['nut', 3, 19.99],
			['adj', 1, -5],
		],
		due: addDays(start, 3),
	};
	console.log(iso(inv.due), money(total(inv)), money(-5), money(123456789), Status[inv.status]);
	const log: string[] = [];
	for (const e of [
		{ kind: 'send' },
		{ kind: 'pay', amount: 100 },
		{ kind: 'pay', amount: 47497 },
		{ kind: 'void', why: 'dup' },
	] as Ev[]) {
		try {
			inv = apply(inv, e);
			log.push(`${e.kind}=${String(inv.status)}`);
		} catch (err) {
			log.push(`${(err as Error).name}: ${(err as Error).message}`);
		}
	}
	console.log(log);
	console.log(inv.notes, inv.due.getUTCDay(), Object.keys(inv).join());
	const weeks = Array.from({ length: 4 }, (_, k) => addDays(start, k * 7)).map(
		(d) => `${d.getUTCMonth() + 1}/${d.getUTCDate()}`,
	);
	console.log(weeks.join(' '), (addDays(start, 366).getTime() - start.getTime()) / 864e5);
	const byLetter = Object.entries(
		inv.lines.reduce<Record<string, number>>(
			(m, [s, q]) => ({ ...m, [s[0]!]: (m[s[0]!] ?? 0) + q }),
			{},
		),
	).sort(([a], [b]) => a.localeCompare(b));
	for (const [k, v] of byLetter) console.log(k.padEnd(4, '.') + String(v).padStart(6));
}
