// Checks of unknown values. A rule is put together with a spread, and its type writes `test` as a method:
// the objects are Dictionaries that hold functions (desugar/function-records.ts).
type Result<T, E = string> = { ok: true; value: T } | { ok: false; error: E };
const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
const fail = <E>(error: E): Result<never, E> => ({ ok: false, error });
interface Rule<T> {
	name: string;
	test(v: T): boolean;
	message?: (v: T) => string;
}
abstract class Schema<T> {
	protected rules: Rule<T>[] = [];
	protected isOptional = false;
	abstract parse(v: unknown, path?: string): Result<T | undefined>;
	optional(): this {
		this.isOptional = true;
		return this;
	}
	refine(name: string, test: (v: T) => boolean, message?: (v: T) => string): this {
		this.rules.push({ name, test, ...(message && { message }) });
		return this;
	}
	protected check(v: T, path: string): Result<T> {
		for (const r of this.rules) if (!r.test(v)) return fail(`${path}: ${r.message?.(v) ?? r.name}`);
		return ok(v);
	}
}
class Str extends Schema<string> {
	min(n: number) {
		return this.refine(
			'min',
			(s) => s.length >= n,
			(s) => `"${s}" is shorter than ${n}`,
		);
	}
	parse(v: unknown, path = '$'): Result<string | undefined> {
		if (v === undefined && this.isOptional) return ok(undefined);
		return typeof v === 'string'
			? this.check(v, path)
			: fail(`${path}: expected string, got ${v === null ? 'null' : typeof v}`);
	}
}
class Num extends Schema<number> {
	int() {
		return this.refine('int', Number.isInteger);
	}
	between(lo: number, hi: number) {
		return this.refine(`between ${lo} and ${hi}`, (n) => n >= lo && n <= hi);
	}
	parse(v: unknown, path = '$'): Result<number | undefined> {
		if (v === undefined && this.isOptional) return ok(undefined);
		return typeof v === 'number'
			? this.check(v, path)
			: fail(`${path}: expected number, got ${typeof v}`);
	}
}
class Arr<T> extends Schema<T[]> {
	constructor(private readonly item: Schema<T>) {
		super();
	}
	parse(v: unknown, path = '$'): Result<T[] | undefined> {
		if (!Array.isArray(v)) return fail(`${path}: expected array`);
		const out: T[] = [];
		for (const [i, x] of v.entries()) {
			const r = this.item.parse(x, `${path}[${i}]`);
			if (!r.ok) return r;
			out.push(r.value as T);
		}
		return this.check(out, path);
	}
}
class Obj extends Schema<Record<string, unknown>> {
	constructor(private readonly shape: Record<string, Schema<any>>) {
		super();
	}
	parse(v: unknown, path = '$'): Result<Record<string, unknown> | undefined> {
		if (typeof v !== 'object' || v === null || Array.isArray(v))
			return fail(`${path}: expected object`);
		const out: Record<string, unknown> = {};
		const src = v as Record<string, unknown>;
		for (const [k, s] of Object.entries(this.shape)) {
			const r = s.parse(src[k], `${path}.${k}`);
			if (!r.ok) return r;
			if (r.value !== undefined) out[k] = r.value;
		}
		return this.check(out, path);
	}
}
const z = {
	string: () => new Str(),
	number: () => new Num(),
	array: <T>(s: Schema<T>) => new Arr(s),
	object: (s: Record<string, Schema<any>>) => new Obj(s),
};
interface Check {
	name: string;
	holds(n: number): boolean;
}
const positive: Check = {
	name: 'positive',
	holds(n) {
		return n > 0;
	},
};
const not = (c: Check): Check => ({ ...c, name: `not ${c.name}`, holds: (n) => !c.holds(n) });

export function main(): void {
	for (const c of [positive, not(positive), not(not(positive))].map((c) => ({ ...c, at: 1 })))
		console.log(c.name, c.holds(c.at));
	const user = z
		.object({
			name: z.string().min(2),
			age: z.number().int().between(0, 120).optional(),
			tags: z.array(z.string()),
		})
		.refine('tags match', (u) => (u.tags as string[]).length < 3);
	const inputs: unknown[] = [
		{ name: 'Ann', age: 30, tags: ['a'], extra: 1 },
		{ name: 'B', tags: [] },
		{ name: 'Bob', age: 1.5, tags: [] },
		{ name: 'Bob', age: 130, tags: [] },
		{ name: 'Bob', tags: ['x', 2] },
		{ name: 'Bob', tags: ['x', 'y', 'z'] },
		null,
		{ name: null, tags: [] },
		{ name: 'Cy', tags: [] },
	];
	for (const i of inputs) {
		const r = user.parse(i);
		console.log(r.ok ? JSON.stringify(r.value) : r.error);
	}
}
