// Shipping quotes: rules in tables, tagged results and currency.
type Result<T, E = string> = { ok: true; value: T } | { ok: false; error: E };
const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
const err = <E>(error: E): Result<never, E> => ({ ok: false, error });
const map = <T, U, E>(r: Result<T, E>, f: (t: T) => U): Result<U, E> => (r.ok ? ok(f(r.value)) : r);
const all = <T, E>(rs: Result<T, E>[]): Result<T[], E[]> => {
	const bad = rs.flatMap((r) => (r.ok ? [] : [r.error]));
	return bad.length ? err(bad) : ok(rs.flatMap((r) => (r.ok ? [r.value] : [])));
};
const ZONES = { eu: ['de', 'fr'], na: ['us', 'ca'] } as const;
type Zone = keyof typeof ZONES;
const RATES: Record<Zone, { base: number; per: number; free?: number }> = {
	eu: { base: 4.5, per: 1.25, free: 100 },
	na: { base: 9, per: 2 },
};
const zoneOf = (c: string): Zone | undefined =>
	(Object.keys(ZONES) as Zone[]).find((z) => (ZONES[z] as readonly string[]).includes(c));
interface Parcel {
	to: string;
	kg: number;
	worth?: number;
}
const quote = ({ to, kg, worth = 0 }: Parcel): Result<number> => {
	const z = zoneOf(to);
	if (!z) return err('no zone for ' + to);
	if (!(kg > 0 && kg <= 30)) return err('bad weight ' + kg);
	const { base, per, free = Infinity } = RATES[z];
	return ok(worth >= free ? 0 : base + Math.ceil(kg) * per);
};
export function main(): void {
	const ps: Parcel[] = [
		{ to: 'de', kg: 1.2 },
		{ to: 'us', kg: 3 },
		{ to: 'fr', kg: 2, worth: 150 },
	];
	for (const p of ps) console.log(map(quote(p), (n) => n.toFixed(2)));
	console.log(
		all(ps.map(quote)),
		all([...ps, { to: 'xx', kg: 1 }, { to: 'de', kg: 0 }].map(quote)),
	);
	const q = quote({ to: 'ca', kg: 31 });
	if (q.ok) console.log('never', q.value);
	else console.log(q.error.toUpperCase());
}
