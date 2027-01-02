'use strict';
// A tiny ORM: models made by a function, relations, scopes, hooks, a query builder over arrays.
const pluralize = (s) =>
	/(s|x|ch)$/.test(s) ? s + 'es' : /y$/.test(s) ? s.slice(0, -1) + 'ies' : s + 's';
class Query {
	constructor(model, rows) {
		this.model = model;
		this.rows = rows;
		this.tests = [];
		this.sorts = [];
		this.max = Infinity;
		this.skip = 0;
		for (const [name, fn] of Object.entries(model.scopes))
			this[name] = (...args) => fn(this, ...args);
	}
	where(a, op, b) {
		if (typeof a === 'function') this.tests.push(a);
		else if (typeof a === 'object')
			for (const k in a)
				this.tests.push((r) => (Array.isArray(a[k]) ? a[k].includes(r[k]) : r[k] === a[k]));
		else {
			const f = {
				'>': (x) => x > b,
				'<': (x) => x < b,
				'!=': (x) => x !== b,
				like: (x) => String(x).toLowerCase().includes(String(b).toLowerCase()),
			}[op];
			this.tests.push((r) => f(r[a]));
		}
		return this;
	}
	order(key, dir = 'asc') {
		this.sorts.push([key, dir === 'asc' ? 1 : -1]);
		return this;
	}
	limit(n, from = 0) {
		this.max = n;
		this.skip = from;
		return this;
	}
	all() {
		return this.rows
			.filter((r) => this.tests.every((t) => t(r)))
			.sort((a, b) => {
				for (const [k, d] of this.sorts) if (a[k] !== b[k]) return a[k] < b[k] ? -d : d;
				return a.id - b.id;
			})
			.slice(this.skip, this.skip + this.max)
			.map((r) => this.model.load(r));
	}
	first() {
		return this.limit(1).all()[0] || null;
	}
	count() {
		return this.all().length;
	}
	pluck(k) {
		return this.all().map((r) => r[k]);
	}
	[Symbol.iterator]() {
		return this.all()[Symbol.iterator]();
	}
}
function createDb() {
	const tables = {},
		models = {};
	function define(name, { fields, hooks = {}, scopes = {}, relations = {} }) {
		const table = pluralize(name.toLowerCase());
		tables[table] = [];
		let next = 1;
		class Model {
			constructor(values = {}) {
				for (const [k, f] of Object.entries(fields)) {
					const v = values[k];
					this[k] =
						v !== undefined
							? v
							: typeof f.default === 'function'
								? f.default()
								: f.default !== undefined
									? f.default
									: null;
				}
				this.id = values.id || null;
			}
			static load(row) {
				return new Model(row);
			}
			static create(values) {
				return new Model(values).save();
			}
			static query() {
				return new Query(Model, tables[table]);
			}
			static find(id) {
				return Model.query().where({ id }).first();
			}
			validate() {
				return Object.entries(fields).flatMap(([k, f]) => {
					const v = this[k];
					if (v === null) return f.required ? [`${k} is required`] : [];
					if (typeof v !== f.type) return [`${k} must be a ${f.type}`];
					return f.check && !f.check(v) ? [`${k} is invalid`] : [];
				});
			}
			save() {
				const errors = this.validate();
				if (errors.length)
					throw Object.assign(new TypeError(`${name}: ${errors.join(', ')}`), { errors });
				if (hooks.beforeSave) hooks.beforeSave(this);
				if (this.id === null) {
					this.id = next++;
					tables[table].push(this.toJSON());
				} else
					Object.assign(
						tables[table].find((r) => r.id === this.id),
						this.toJSON(),
					);
				return this;
			}
			remove() {
				const i = tables[table].findIndex((r) => r.id === this.id);
				if (i >= 0) tables[table].splice(i, 1);
				return i >= 0;
			}
			toJSON() {
				const o = { id: this.id };
				for (const k of Object.keys(fields)) o[k] = this[k];
				return o;
			}
			related(rel) {
				const r = relations[rel];
				if (!r) throw new Error(`${name} has no ${rel}`);
				const M = models[r.model];
				return r.many ? M.query().where({ [r.key]: this.id }) : M.find(this[r.key]);
			}
		}
		Model.scopes = scopes;
		Model.table = table;
		models[name] = Model;
		return Model;
	}
	return { define, tables };
}
exports.main = function () {
	const db = createDb();
	const User = db.define('User', {
		fields: {
			name: { type: 'string', required: true },
			age: { type: 'number', check: (n) => n >= 0 },
			role: { type: 'string', default: 'guest' },
		},
		scopes: { adults: (q) => q.where('age', '>', 17), named: (q, s) => q.where('name', 'like', s) },
		relations: { posts: { model: 'Post', key: 'userId', many: true } },
		hooks: {
			beforeSave: (u) => {
				u.name = u.name.trim();
			},
		},
	});
	const Post = db.define('Post', {
		fields: {
			title: { type: 'string', required: true },
			userId: { type: 'number' },
			tags: { type: 'object', default: () => [] },
		},
		relations: { author: { model: 'User', key: 'userId' } },
	});
	const [ann, bo] = [
		{ name: ' Ann ', age: 30, role: 'admin' },
		{ name: 'Bo', age: 12 },
		{ name: 'Annika', age: 19 },
	].map((u) => User.create(u));
	Post.create({ title: 'One', userId: ann.id, tags: ['x'] });
	Post.create({ title: 'Two', userId: ann.id });
	Post.create({ title: 'Three', userId: bo.id });
	console.log(
		User.query().adults().named('ann').order('age').pluck('name'),
		ann.related('posts').order('title', 'desc').pluck('title'),
		Post.find(3).related('author').name,
	);
	bo.age = 18;
	bo.save();
	console.log(
		User.query().adults().count(),
		User.find(2).toJSON(),
		User.find(9),
		User.table,
		Post.table,
	);
	for (const bad of [{ age: -1 }, { name: 5, age: 'x' }]) {
		try {
			User.create(bad);
		} catch (e) {
			console.log(e.name, e.message, e.errors.length);
		}
	}
	const titles = [];
	for (const p of Post.query()
		.where({ userId: [1, 2] })
		.limit(2, 1))
		titles.push(p.title);
	console.log(titles, Post.find(1).remove(), Post.query().count(), JSON.stringify(db.tables.posts));
	try {
		ann.related('cats');
	} catch (e) {
		console.log(e.message);
	}
};
