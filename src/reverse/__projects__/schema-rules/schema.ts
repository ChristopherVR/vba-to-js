export type Result<T> = { ok: true; value: T } | { ok: false; errors: string[] };
export abstract class Schema<T> {
	abstract check(v: unknown, path: string): Result<T>;
	parse(v: unknown): T {
		const r = this.check(v, '$');
		if (!r.ok) throw new Error(r.errors.join('; '));
		return r.value;
	}
	optional(): Schema<T | undefined> {
		return new Optional(this);
	}
	refine(test: (v: T) => boolean, message: string): Schema<T> {
		return new Refined(this, test, message);
	}
}
class Optional<T> extends Schema<T | undefined> {
	constructor(private readonly inner: Schema<T>) {
		super();
	}
	check(v: unknown, path: string): Result<T | undefined> {
		return v === undefined ? { ok: true, value: undefined } : this.inner.check(v, path);
	}
}
class Refined<T> extends Schema<T> {
	constructor(
		private readonly inner: Schema<T>,
		private readonly test: (v: T) => boolean,
		private readonly message: string,
	) {
		super();
	}
	check(v: unknown, path: string): Result<T> {
		const r = this.inner.check(v, path);
		return r.ok && !this.test(r.value) ? { ok: false, errors: [`${path} ${this.message}`] } : r;
	}
}
class Typed<T> extends Schema<T> {
	constructor(private readonly name: 'string' | 'number' | 'boolean') {
		super();
	}
	check(v: unknown, path: string): Result<T> {
		return typeof v === this.name
			? { ok: true, value: v as T }
			: {
					ok: false,
					errors: [
						`${path} is ${v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v}, not ${this.name}`,
					],
				};
	}
}
class ListOf<T> extends Schema<T[]> {
	constructor(private readonly item: Schema<T>) {
		super();
	}
	check(v: unknown, path: string): Result<T[]> {
		if (!Array.isArray(v)) return { ok: false, errors: [`${path} is no array`] };
		const errors: string[] = [];
		const value: T[] = [];
		v.forEach((x, i) => {
			const r = this.item.check(x, `${path}[${i}]`);
			if (r.ok) value.push(r.value);
			else errors.push(...r.errors);
		});
		return errors.length ? { ok: false, errors } : { ok: true, value };
	}
}
class Shape extends Schema<Record<string, unknown>> {
	constructor(private readonly fields: Record<string, Schema<unknown>>) {
		super();
	}
	check(v: unknown, path: string): Result<Record<string, unknown>> {
		if (typeof v !== 'object' || v === null || Array.isArray(v))
			return { ok: false, errors: [`${path} is no object`] };
		const o = v as Record<string, unknown>;
		const errors: string[] = [];
		const value: Record<string, unknown> = {};
		for (const [k, s] of Object.entries(this.fields)) {
			const r = s.check(o[k], `${path}.${k}`);
			if (!r.ok) errors.push(...r.errors);
			else if (r.value !== undefined) value[k] = r.value;
		}
		for (const k of Object.keys(o)) if (!(k in this.fields)) errors.push(`${path}.${k} is unknown`);
		return errors.length ? { ok: false, errors } : { ok: true, value };
	}
}
export const s = {
	string: () => new Typed<string>('string'),
	number: () => new Typed<number>('number'),
	boolean: () => new Typed<boolean>('boolean'),
	list: <T>(t: Schema<T>) => new ListOf(t),
	shape: (f: Record<string, Schema<unknown>>) => new Shape(f),
};
