class Type {
	constructor(name, test) {
		this.name = name;
		this.test = test;
		this.rules = [];
		this.isOptional = false;
	}
	rule(text, fn) {
		this.rules.push({ text, fn });
		return this;
	}
	optional() {
		this.isOptional = true;
		return this;
	}
	min(n) {
		return this.rule(`at least ${n}`, (v) => (typeof v === 'string' ? v.length : v) >= n);
	}
	max(n) {
		return this.rule(`at most ${n}`, (v) => (v.length ?? v) <= n);
	}
	check(v, path) {
		if (v === undefined) return this.isOptional ? [] : [`${path}: missing`];
		if (!this.test(v)) return [`${path}: not a ${this.name}`];
		return this.rules.filter((r) => !r.fn(v)).map((r) => `${path}: ${r.text}`);
	}
}
class ListType extends Type {
	constructor(of) {
		super('list', Array.isArray);
		this.of = of;
	}
	check(v, path) {
		const own = super.check(v, path);
		return own.length ? own : v.flatMap((x, i) => this.of.check(x, `${path}[${i}]`));
	}
}
exports.types = {
	string: () => new Type('string', (v) => typeof v === 'string'),
	number: () => new Type('number', (v) => typeof v === 'number' && !isNaN(v)),
	list: (of) => new ListType(of),
};
exports.Schema = class Schema {
	constructor(shape) {
		this.shape = shape;
	}
	check(o) {
		if (o === null || typeof o !== 'object') return { ok: false, errors: ['not an object'] };
		const errors = [];
		for (const key in this.shape) errors.push(...this.shape[key].check(o[key], key));
		for (const key of Object.keys(o)) if (!(key in this.shape)) errors.push(`${key}: unknown`);
		return { ok: errors.length === 0, errors };
	}
};
