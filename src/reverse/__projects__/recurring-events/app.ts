// Dates: a small calendar, recurring events and durations.
type Rule = { every: 'day' | 'week' | 'month'; n?: number; until: Date };
const DAY = 86400000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));
function* occurs(from: Date, { every, n = 1, until }: Rule): Generator<Date> {
	for (let i = 0; ; i += n) {
		const d =
			every === 'month'
				? utc(from.getUTCFullYear(), from.getUTCMonth() + 1 + i, from.getUTCDate())
				: new Date(from.getTime() + i * DAY * (every === 'week' ? 7 : 1));
		if (d > until) return;
		yield d;
	}
}
const human = (ms: number): string => {
	const parts: string[] = [];
	for (const [u, s] of [
		['d', DAY],
		['h', 3600000],
		['m', 60000],
	] as const) {
		const q = Math.trunc(ms / s);
		if (q) parts.push(q + u);
		ms %= s;
	}
	return parts.join(' ') || '0m';
};
function month(y: number, m: number): string[] {
	const first = utc(y, m, 1).getUTCDay();
	const days = utc(y, m + 1, 0).getUTCDate();
	const cells = [
		...Array<string>(first).fill('  '),
		...Array.from({ length: days }, (_, i) => String(i + 1).padStart(2)),
	];
	const out: string[] = [];
	while (cells.length) out.push(cells.splice(0, 7).join(' ').trimEnd());
	return out;
}
export function main(): void {
	console.log(
		[...occurs(utc(2024, 2, 26), { every: 'day', n: 2, until: utc(2024, 3, 4) })].map(iso),
	);
	console.log(
		[...occurs(utc(2023, 12, 30), { every: 'week', until: utc(2024, 1, 20) })].map(iso).join(),
		[...occurs(utc(2024, 1, 15), { every: 'month', until: utc(2024, 4, 15) })].map(iso).length,
	);
	console.log(human(93784000), human(0), human(3600000));
	month(2024, 2).forEach((l) => console.log('|' + l));
	const a = utc(2024, 5, 6);
	console.log(
		a < utc(2024, 5, 7),
		+a === a.getTime(),
		new Date(iso(a)).getTime() === a.getTime(),
		a.getUTCDay(),
		JSON.stringify({ a }),
	);
}
