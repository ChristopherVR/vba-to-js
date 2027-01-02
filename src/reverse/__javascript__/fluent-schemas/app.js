'use strict';
// A tiny validation library in the fluent style.
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
class Issue {
	constructor(path, code, text) {
		this.path = path;
		this.code = code;
		this.text = text;
	}
	toString() {
		return `${this.path.join('.') || '(root)'}: ${this.text}`;
	}
}
class Schema {
	constructor() {
		this.checks = [];
		this.isOptional = false;
		this.fallback = undefined;
	}
	clone() {
		const c = Object.create(Object.getPrototypeOf(this));
		Object.assign(c, this);
		c.checks = [...this.checks];
		return c;
	}
	refine(test, text) {
		const c = this.clone();
		c.checks.push({ test, text });
		return c;
	}
	optional() {
		const c = this.clone();
		c.isOptional = true;
		return c;
	}
	default(v) {
		const c = this.clone();
		c.fallback = v;
		return c;
	}
	parse(v) {
		const r = this.safeParse(v);
		if (!r.ok) {
			const e = new Error(r.issues.map(String).join('; '));
			e.issues = r.issues;
			throw e;
		}
		return r.value;
	}
	safeParse(v, path = []) {
		if (v === undefined) {
			if (this.fallback !== undefined)
				v = typeof this.fallback === 'function' ? this.fallback() : this.fallback;
			else if (this.isOptional) return { ok: true, value: undefined };
			else return { ok: false, issues: [new Issue(path, 'missing', 'is required')] };
		}
		const r = this.read(v, path);
		if (!r.ok) return r;
		const issues = this.checks
			.filter((c) => !c.test(r.value))
			.map((c) => new Issue(path, 'custom', c.text));
		return issues.length ? { ok: false, issues } : r;
	}
}
class Text extends Schema {
	read(v, path) {
		return typeof v === 'string'
			? { ok: true, value: v }
			: { ok: false, issues: [new Issue(path, 'type', `expected text, got ${typeof v}`)] };
	}
	min(n) {
		return this.refine((s) => s.length >= n, `at least ${n} characters`);
	}
	email() {
		return this.refine((s) => /^[^@\s]+@[^@\s]+$/.test(s), 'not an address');
	}
	trim() {
		return new Mapped(this, (s) => s.trim());
	}
}
class Num extends Schema {
	read(v, path) {
		return typeof v === 'number' && !Number.isNaN(v)
			? { ok: true, value: v }
			: { ok: false, issues: [new Issue(path, 'type', `expected number, got ${typeof v}`)] };
	}
	int() {
		return this.refine(Number.isInteger, 'not whole');
	}
	between(a, b) {
		return this.refine((n) => n >= a && n <= b, `not in ${a}..${b}`);
	}
}
class Mapped extends Schema {
	constructor(inner, fn) {
		super();
		this.inner = inner;
		this.fn = fn;
	}
	read(v, path) {
		const r = this.inner.safeParse(v, path);
		return r.ok ? { ok: true, value: this.fn(r.value) } : r;
	}
}
class List extends Schema {
	constructor(item) {
		super();
		this.item = item;
	}
	read(v, path) {
		if (!Array.isArray(v)) return { ok: false, issues: [new Issue(path, 'type', 'expected list')] };
		const out = [],
			issues = [];
		v.forEach((x, i) => {
			const r = this.item.safeParse(x, [...path, i]);
			if (r.ok) out.push(r.value);
			else issues.push(...r.issues);
		});
		return issues.length ? { ok: false, issues } : { ok: true, value: out };
	}
}
class Obj extends Schema {
	constructor(shape) {
		super();
		this.shape = shape;
	}
	read(v, path) {
		if (!isPlain(v)) return { ok: false, issues: [new Issue(path, 'type', 'expected object')] };
		const out = {},
			issues = [];
		for (const [k, s] of Object.entries(this.shape)) {
			const r = s.safeParse(v[k], [...path, k]);
			if (!r.ok) issues.push(...r.issues);
			else if (r.value !== undefined) out[k] = r.value;
		}
		return issues.length ? { ok: false, issues } : { ok: true, value: out };
	}
	extend(more) {
		return new Obj({ ...this.shape, ...more });
	}
}
const z = {
	text: () => new Text(),
	num: () => new Num(),
	list: (s) => new List(s),
	obj: (s) => new Obj(s),
};
exports.main = function () {
	const user = z.obj({
		name: z.text().trim(),
		mail: z.text().email().optional(),
		age: z.num().int().between(0, 130),
		tags: z.list(z.text().min(2)).default(() => []),
	});
	console.log(user.parse({ name: ' Ann ', age: 30 }));
	const bad = user.safeParse({ name: 5, mail: 'x', age: 30.5, tags: ['ok', 'n', 3] });
	for (const i of bad.issues) console.log(i.code, String(i));
	const admin = user.extend({ level: z.num().default(1) });
	console.log(JSON.stringify(admin.parse({ name: 'Bo', age: 7, tags: ['aa'], mail: 'b@c' })));
	try {
		admin.parse({ name: 'Bo' });
	} catch (e) {
		console.log(e.message, e.issues.length, e.issues[0].path);
	}
	try {
		user.parse(null);
	} catch (e) {
		console.log(e.message);
	}
};
