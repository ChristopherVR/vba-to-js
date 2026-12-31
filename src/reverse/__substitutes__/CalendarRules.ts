// A month as lines, week numbers, rules that repeat, and working days.
const DAY = 86_400_000;
const utc = (y: number, m: number, d = 1): Date => new Date(Date.UTC(y, m - 1, d));
const iso = (d: Date): string => d.toISOString().slice(0, 10);
const add = (d: Date, n: number): Date => new Date(d.getTime() + n * DAY);
const days = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();
function grid(y: number, m: number): string[] {
	const lead = (utc(y, m).getUTCDay() + 6) % 7;
	const cells = [
		...Array(lead).fill('  '),
		...Array.from({ length: days(y, m) }, (_, i) => String(i + 1).padStart(2)),
	];
	const out: string[] = [];
	while (cells.length) out.push(cells.splice(0, 7).join(' '));
	return out;
}
const week = (d: Date): string => {
	const t = add(d, 3 - ((d.getUTCDay() + 6) % 7));
	const first = utc(t.getUTCFullYear(), 1, 4);
	return `${t.getUTCFullYear()}-W${String(1 + Math.round(((+t - +first) / DAY - 3 + ((first.getUTCDay() + 6) % 7)) / 7)).padStart(2, '0')}`;
};
type Rule = {
	every: 'day' | 'week' | 'month';
	step?: number;
	count?: number;
	until?: Date;
	on?: number[];
};
function* recur(start: Date, r: Rule): Generator<Date, void> {
	const step = r.step ?? 1;
	let n = 0;
	for (let i = 0; n < (r.count ?? Infinity); i++) {
		let c: Date[] = [];
		if (r.every === 'day') c = [add(start, i * step)];
		else if (r.every === 'week')
			c = (r.on ?? [start.getUTCDay()]).map((w) =>
				add(start, i * step * 7 + ((w - start.getUTCDay() + 7) % 7)),
			);
		else {
			const m = start.getUTCMonth() + i * step;
			const y = start.getUTCFullYear() + Math.floor(m / 12);
			const mm = (m % 12) + 1;
			if (start.getUTCDate() <= days(y, mm)) c = [utc(y, mm, start.getUTCDate())];
		}
		for (const d of c) {
			if (r.until && d > r.until) return;
			yield d;
			if (++n >= (r.count ?? Infinity)) return;
		}
	}
}
const holidays = new Set(['2026-12-25', '2027-01-01']);
const isWork = (d: Date): boolean => ![0, 6].includes(d.getUTCDay()) && !holidays.has(iso(d));
const plus = (d: Date, n: number): Date => {
	let at = d;
	while (n > 0) {
		at = add(at, 1);
		if (isWork(at)) n--;
	}
	return at;
};
export function main(): void {
	console.log(grid(2027, 2).join('\n'));
	console.log(grid(2026, 8).length, days(2024, 2), days(2100, 2));
	for (const d of [utc(2026, 12, 31), utc(2027, 1, 4), utc(2021, 1, 3), utc(2020, 12, 31)])
		console.log(iso(d), week(d));
	console.log([...recur(utc(2027, 1, 31), { every: 'month', count: 4 })].map(iso));
	console.log(
		Array.from(
			recur(utc(2027, 1, 4), { every: 'week', on: [1, 3], until: utc(2027, 1, 20) }),
			(d) => iso(d).slice(5),
		).join(' '),
	);
	console.log([...recur(utc(2027, 2, 27), { every: 'day', step: 2, count: 3 })].map(iso).join());
	console.log(iso(plus(utc(2026, 12, 24), 5)), [utc(2026, 12, 25), utc(2026, 12, 28)].map(isWork));
}
