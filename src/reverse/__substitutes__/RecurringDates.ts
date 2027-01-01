// Dates, money and schedules: recurring events, working days, overlaps and a calendar.
const DAY = 86_400_000;
const utc = (y: number, m: number, d: number, h = 0) => new Date(Date.UTC(y, m - 1, d, h));
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
type Rule = {
	every: 'day' | 'week' | 'month';
	step?: number;
	count: number;
	skip?: (d: Date) => boolean;
};
function* occurrences(
	start: Date,
	{ every, step = 1, count, skip = () => false }: Rule,
): Generator<Date> {
	for (let i = 0, made = 0; made < count; i++) {
		let d: Date;
		if (every === 'month') {
			const m = start.getUTCMonth() + i * step;
			const last = new Date(Date.UTC(start.getUTCFullYear(), m + 1, 0)).getUTCDate();
			d = new Date(Date.UTC(start.getUTCFullYear(), m, Math.min(start.getUTCDate(), last)));
		} else d = addDays(start, i * step * (every === 'week' ? 7 : 1));
		if (skip(d)) continue;
		made++;
		yield d;
	}
}
const weekend = (d: Date) => [0, 6].includes(d.getUTCDay());
function workdays(a: Date, b: Date): number {
	let n = 0;
	for (let d = a; d <= b; d = addDays(d, 1)) if (!weekend(d)) n++;
	return n;
}
interface Slot {
	from: Date;
	to: Date;
	who: string;
}
const overlaps = (a: Slot, b: Slot) => a.from < b.to && b.from < a.to;
function merge(slots: readonly Slot[]): [string, string, number][] {
	const sorted = [...slots].sort((a, b) => +a.from - +b.from);
	const out: Slot[] = [];
	for (const s of sorted) {
		const last = out[out.length - 1];
		if (last && s.from <= last.to) {
			last.to = new Date(Math.max(+last.to, +s.to));
			last.who += '+' + s.who;
		} else out.push({ ...s });
	}
	return out.map((s) => [s.from.toISOString().slice(11, 16), s.who, (+s.to - +s.from) / 3_600_000]);
}
function calendar(y: number, m: number): string[] {
	const first = utc(y, m, 1);
	const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
	const cells = [
		...Array((first.getUTCDay() + 6) % 7).fill('  '),
		...Array.from({ length: days }, (_, i) => String(i + 1).padStart(2)),
	];
	const rows: string[] = [];
	for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7).join(' '));
	return rows;
}
export function main(): void {
	console.log([...occurrences(utc(2024, 1, 31), { every: 'month', count: 4 })].map(iso));
	console.log(
		[...occurrences(utc(2026, 12, 31), { every: 'day', count: 4, skip: weekend })]
			.map(iso)
			.join(' '),
	);
	console.log(
		[...occurrences(utc(2024, 2, 20), { every: 'week', step: 2, count: 3 })].map(
			(d) => `${d.getUTCDate()}/${d.getUTCMonth() + 1}`,
		),
	);
	console.log(
		workdays(utc(2027, 1, 1), utc(2027, 1, 31)),
		(+utc(2024, 3, 1) - +utc(2024, 2, 1)) / DAY,
	);
	const s: Slot[] = [
		{ from: utc(2027, 1, 4, 9), to: utc(2027, 1, 4, 11), who: 'a' },
		{ from: utc(2027, 1, 4, 13), to: utc(2027, 1, 4, 14), who: 'c' },
		{ from: utc(2027, 1, 4, 10), to: utc(2027, 1, 4, 12), who: 'b' },
	];
	console.log(overlaps(s[0]!, s[1]!), overlaps(s[0]!, s[2]!), merge(s), s[0]!.who);
	calendar(2027, 2).forEach((r) => console.log(r));
	const d = new Date('2027-01-15T10:30:00Z');
	d.setUTCMonth(13);
	d.setUTCHours(25, 61);
	console.log(d.toISOString(), d > utc(2028, 1, 1), JSON.stringify({ at: d }));
}
