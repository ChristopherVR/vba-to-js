export type Check<T> = (
	x: unknown,
	path: string,
) => { ok: true; value: T } | { ok: false; errors: string[] };
const ok = <T>(value: T) => ({ ok: true as const, value }),
	bad = (...errors: string[]) => ({ ok: false as const, errors });
export const str: Check<string> = (x, p) => (typeof x === 'string' ? ok(x) : bad(`${p}: text`));
export const int =
	(min = -Infinity, max = Infinity): Check<number> =>
	(x, p) =>
		typeof x !== 'number' || !Number.isInteger(x)
			? bad(`${p}: whole number`)
			: x < min || x > max
				? bad(`${p}: ${min}..${max}`)
				: ok(x);
export const list =
	<T>(of: Check<T>): Check<T[]> =>
	(x, p) => {
		if (!Array.isArray(x)) return bad(`${p}: list`);
		const all = x.map((y, i) => of(y, `${p}[${i}]`));
		const errors = all.flatMap((r) => (r.ok ? [] : r.errors));
		return errors.length ? bad(...errors) : ok(all.map((r) => (r as { value: T }).value));
	};
export const optional =
	<T>(of: Check<T>, other: T): Check<T> =>
	(x, p) =>
		x === undefined ? ok(other) : of(x, p);
export const shape =
	<T extends object>(fields: { [K in keyof T]: Check<T[K]> }): Check<T> =>
	(x, p) => {
		if (typeof x !== 'object' || x === null) return bad(`${p}: object`);
		const out: Partial<T> = {};
		const errors: string[] = [];
		for (const k in fields) {
			const r = fields[k]((x as Record<string, unknown>)[k], p ? `${p}.${k}` : k);
			if (r.ok) out[k] = r.value;
			else errors.push(...r.errors);
		}
		return errors.length ? bad(...errors) : ok(out as T);
	};
