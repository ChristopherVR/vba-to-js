// Schemas as objects with one method, whose path may be left out.
interface Schema<T> {
	parse(v: unknown, path?: string): T;
}
type Infer<S> = S extends Schema<infer T> ? T : never;
class Invalid extends Error {
	readonly issues: string[];
	constructor(issues: string[]) {
		super(issues.join('; '));
		this.issues = issues;
	}
}
const str = (o: { min?: number; pattern?: RegExp } = {}): Schema<string> => ({
	parse(v, path = '$') {
		if (typeof v !== 'string')
			throw new Invalid([`${path}: expected string, got ${v === null ? 'null' : typeof v}`]);
		if (o.min !== undefined && v.length < o.min) throw new Invalid([`${path}: too short`]);
		if (o.pattern && !o.pattern.test(v)) throw new Invalid([`${path}: no match`]);
		return v;
	},
});
const num = (): Schema<number> => ({
	parse(v, path = '$') {
		if (typeof v !== 'number' || !Number.isFinite(v))
			throw new Invalid([`${path}: expected number`]);
		return v;
	},
});
const list = <T>(item: Schema<T>): Schema<T[]> => ({
	parse(v, path = '$') {
		if (!Array.isArray(v)) throw new Invalid([`${path}: expected list`]);
		return collect(v.map((x, i) => () => item.parse(x, `${path}[${i}]`)));
	},
});
const optional = <T>(s: Schema<T>): Schema<T | undefined> => ({
	parse: (v, path) => (v === undefined ? undefined : s.parse(v, path)),
});
function collect<T>(jobs: (() => T)[]): T[] {
	const out: T[] = [],
		issues: string[] = [];
	for (const j of jobs)
		try {
			out.push(j());
		} catch (e) {
			if (!(e instanceof Invalid)) throw e;
			issues.push(...e.issues);
		}
	if (issues.length) throw new Invalid(issues);
	return out;
}
const object = <S extends Record<string, Schema<unknown>>>(
	shape: S,
): Schema<{ [K in keyof S]: Infer<S[K]> }> => ({
	parse(v, path = '$') {
		if (typeof v !== 'object' || v === null) throw new Invalid([`${path}: expected object`]);
		const o = v as Record<string, unknown>;
		const pairs = collect(
			Object.entries(shape).map(
				([k, s]) =>
					() =>
						[k, s.parse(o[k], `${path}.${k}`)] as const,
			),
		);
		return Object.fromEntries(pairs) as { [K in keyof S]: Infer<S[K]> };
	},
});
const Order = object({
	id: str({ pattern: /^[A-Z]{2}-\d+$/ }),
	items: list(object({ name: str({ min: 2 }), price: num(), note: optional(str()) })),
});
type Placed = Infer<typeof Order>;
const money = (n: number): string => {
	const [w, f] = Math.abs(n).toFixed(2).split('.') as [string, string];
	return `${n < 0 ? '-' : ''}$${w.replace(/\B(?=(\d{3})+$)/g, ',')}.${f}`;
};
const total = (o: Placed): number => o.items.reduce((s, i) => s + i.price, 0);
export function main(): void {
	const good = Order.parse(
		JSON.parse(
			'{"id":"AB-12","items":[{"name":"desk","price":1200.5},{"name":"lamp","price":34.25,"note":"red"}]}',
		),
	);
	console.log(good.id, money(total(good)), good.items[1]!.note, good.items[0]!.note);
	for (const bad of [
		'{"id":"x","items":[{"name":"a","price":"1"},{"name":"ok","price":2}]}',
		'{"id":null}',
		'[]',
		'3',
	])
		try {
			Order.parse(JSON.parse(bad));
			console.log('?');
		} catch (e) {
			console.log(e instanceof Invalid, (e as Error).message);
		}
	console.log(money(-1234567.891), money(0), money(999));
}
