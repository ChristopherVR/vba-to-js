// Form fields checked by chained builders: a value of an object or undefined.
type Check<T> = (v: T) => string | undefined;
abstract class Schema<T> {
	protected readonly checks: Check<T>[] = [];
	protected isOptional = false;
	optional(): this {
		this.isOptional = true;
		return this;
	}
	protected abstract coerce(v: unknown): T | undefined;
	protected add(c: Check<T>): this {
		this.checks.push(c);
		return this;
	}
	parse(v: unknown, at = 'value'): { value?: T; errors: string[] } {
		if (v === undefined || v === null)
			return this.isOptional ? { errors: [] } : { errors: [`${at}: required`] };
		const c = this.coerce(v);
		if (c === undefined) return { errors: [`${at}: wrong type`] };
		const errors = this.checks
			.map((f) => f(c))
			.filter((e): e is string => e !== undefined)
			.map((e) => `${at}: ${e}`);
		return errors.length ? { errors } : { value: c, errors };
	}
}
class Str extends Schema<string> {
	protected coerce(v: unknown): string | undefined {
		return typeof v === 'string' ? v : undefined;
	}
	min(n: number): this {
		return this.add((s) => (s.length < n ? `at least ${n} characters` : undefined));
	}
	match(r: RegExp, m = 'bad format'): this {
		return this.add((s) => (r.test(s) ? undefined : m));
	}
}
class Num extends Schema<number> {
	protected coerce(v: unknown): number | undefined {
		const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
		return Number.isNaN(n) ? undefined : n;
	}
	between(a: number, b: number): this {
		return this.add((n) => (n < a || n > b ? `not in ${a}..${b}` : undefined));
	}
	int(): this {
		return this.add((n) => (Number.isInteger(n) ? undefined : 'not whole'));
	}
}
class Obj<T extends Record<string, unknown>> extends Schema<T> {
	constructor(private readonly shape: { [K in keyof T]: Schema<T[K]> }) {
		super();
	}
	protected coerce(v: unknown): T | undefined {
		return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as T) : undefined;
	}
	override parse(v: unknown, at = 'form'): { value?: T; errors: string[] } {
		const c = this.coerce(v);
		if (!c) return { errors: [`${at}: wrong type`] };
		const out: Record<string, unknown> = {};
		const errors: string[] = [];
		for (const key of Object.keys(this.shape)) {
			const r = this.shape[key as keyof T].parse(c[key], `${at}.${key}`);
			errors.push(...r.errors);
			if (r.value !== undefined) out[key] = r.value;
		}
		return errors.length ? { errors } : { value: out as T, errors };
	}
}
const f = {
	str: () => new Str(),
	num: () => new Num(),
	obj: <T extends Record<string, unknown>>(s: { [K in keyof T]: Schema<T[K]> }) => new Obj<T>(s),
};
export function main(): void {
	const user = f.obj({
		name: f.str().min(2),
		age: f.num().int().between(0, 130),
		mail: f
			.str()
			.match(/^\S+@\S+$/)
			.optional(),
	});
	for (const x of [
		{ name: 'Ann', age: '41', mail: 'a@b' },
		{ name: 'B', age: 200.5 },
		{ age: 'x', mail: 'no' },
		null,
		'str',
		[1],
	]) {
		const r = user.parse(x);
		console.log(r.errors.length ? r.errors.join('; ') : JSON.stringify(r.value));
	}
}
