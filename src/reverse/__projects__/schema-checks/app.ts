// A typed schema validator with inference, unions, defaults and nested error paths.
type Issue = { path: (string | number)[]; message: string };
type Result<T> = { ok: true; value: T } | { ok: false; issues: Issue[] };
abstract class Schema<T> {
	abstract check(v: unknown, path: (string | number)[]): Result<T>;
	parse(v: unknown): T {
		const r = this.check(v, []);
		if (!r.ok) throw new SchemaError(r.issues);
		return r.value;
	}
	optional(): Schema<T | undefined> {
		return new Optional(this);
	}
	default(d: T): Schema<T> {
		return new WithDefault(this, d);
	}
	refine(test: (v: T) => boolean, message: string): Schema<T> {
		return new Refined(this, test, message);
	}
}
class SchemaError extends Error {
	constructor(readonly issues: Issue[]) {
		super(issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '));
		this.name = 'SchemaError';
	}
}
const fail = (path: (string | number)[], message: string): { ok: false; issues: Issue[] } => ({
	ok: false,
	issues: [{ path, message }],
});
class Str extends Schema<string> {
	constructor(private min = 0) {
		super();
	}
	check(v: unknown, path: (string | number)[]): Result<string> {
		if (typeof v !== 'string')
			return fail(path, `expected string, got ${v === null ? 'null' : typeof v}`);
		return v.length < this.min ? fail(path, `shorter than ${this.min}`) : { ok: true, value: v };
	}
}
class Num extends Schema<number> {
	check(v: unknown, path: (string | number)[]): Result<number> {
		return typeof v === 'number' && !Number.isNaN(v)
			? { ok: true, value: v }
			: fail(path, 'expected number');
	}
}
class Optional<T> extends Schema<T | undefined> {
	constructor(private inner: Schema<T>) {
		super();
	}
	check(v: unknown, path: (string | number)[]): Result<T | undefined> {
		return v === undefined ? { ok: true, value: undefined } : this.inner.check(v, path);
	}
}
class WithDefault<T> extends Schema<T> {
	constructor(
		private inner: Schema<T>,
		private d: T,
	) {
		super();
	}
	check(v: unknown, path: (string | number)[]): Result<T> {
		return v === undefined ? { ok: true, value: this.d } : this.inner.check(v, path);
	}
}
class Refined<T> extends Schema<T> {
	constructor(
		private inner: Schema<T>,
		private test: (v: T) => boolean,
		private message: string,
	) {
		super();
	}
	check(v: unknown, path: (string | number)[]): Result<T> {
		const r = this.inner.check(v, path);
		return r.ok && !this.test(r.value) ? fail(path, this.message) : r;
	}
}
class Arr<T> extends Schema<T[]> {
	constructor(private item: Schema<T>) {
		super();
	}
	check(v: unknown, path: (string | number)[]): Result<T[]> {
		if (!Array.isArray(v)) return fail(path, 'expected array');
		const out: T[] = [],
			issues: Issue[] = [];
		v.forEach((x, i) => {
			const r = this.item.check(x, [...path, i]);
			if (r.ok) out.push(r.value);
			else issues.push(...r.issues);
		});
		return issues.length ? { ok: false, issues } : { ok: true, value: out };
	}
}
class Obj<S extends Record<string, Schema<any>>> extends Schema<{ [K in keyof S]: any }> {
	constructor(private shape: S) {
		super();
	}
	check(v: unknown, path: (string | number)[]): Result<{ [K in keyof S]: any }> {
		if (typeof v !== 'object' || v === null || Array.isArray(v))
			return fail(path, 'expected object');
		const out: Record<string, unknown> = {},
			issues: Issue[] = [];
		for (const [k, s] of Object.entries(this.shape)) {
			const r = s.check((v as Record<string, unknown>)[k], [...path, k]);
			if (r.ok) {
				if (r.value !== undefined) out[k] = r.value;
			} else issues.push(...r.issues);
		}
		for (const k of Object.keys(v))
			if (!(k in this.shape)) issues.push({ path: [...path, k], message: 'unknown key' });
		return issues.length
			? { ok: false, issues }
			: { ok: true, value: out as { [K in keyof S]: any } };
	}
}
class Union<T> extends Schema<T> {
	constructor(private all: Schema<any>[]) {
		super();
	}
	check(v: unknown, path: (string | number)[]): Result<T> {
		for (const s of this.all) {
			const r = s.check(v, path);
			if (r.ok) return r;
		}
		return fail(path, `none of ${this.all.length} matched`);
	}
}
const s = {
	str: (min?: number) => new Str(min),
	num: () => new Num(),
	arr: <T>(x: Schema<T>) => new Arr(x),
	obj: <S extends Record<string, Schema<any>>>(x: S) => new Obj(x),
	or: (...all: Schema<any>[]) => new Union<any>(all),
};
export function main(): void {
	const user = s.obj({
		name: s.str(2),
		age: s
			.num()
			.refine((n) => n >= 0, 'negative')
			.optional(),
		tags: s.arr(s.or(s.str(), s.num())).default([]),
		home: s.obj({ city: s.str() }).optional(),
	});
	const tries: unknown[] = [
		{ name: 'Ann', age: 3 },
		{ name: 'B', age: -1, x: 1 },
		{ name: 'Cy', tags: ['a', 1, null], home: { city: 5 } },
		'no',
		null,
		{ name: 'Di', tags: [1], home: { city: 'Rome' } },
	];
	for (const t of tries) {
		try {
			console.log(JSON.stringify(user.parse(t)));
		} catch (e) {
			console.log(e instanceof SchemaError ? `${e.name} ${e.issues.length} ${e.message}` : 'other');
		}
	}
}
