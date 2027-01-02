// A library from before modules: helpers that copy members into prototypes, inside a function that
// gives the library. What some fields hold is only known when the program runs.
var Kit = (function (root) {
	var slice = Array.prototype.slice,
		has = Object.prototype.hasOwnProperty;
	function extend(to) {
		slice.call(arguments, 1).forEach(function (from) {
			for (var k in from) if (has.call(from, k)) to[k] = from[k];
		});
		return to;
	}
	var Events = {
		on: function (name, fn, ctx) {
			this._on = this._on || {};
			(this._on[name] = this._on[name] || []).push({ fn: fn, ctx: ctx || this });
			return this;
		},
		off: function (name, fn) {
			if (!this._on || !this._on[name]) return this;
			this._on[name] = fn
				? this._on[name].filter(function (h) {
						return h.fn !== fn;
					})
				: [];
			return this;
		},
		trigger: function (name) {
			var args = slice.call(arguments, 1),
				list = this._on && this._on[name];
			if (list)
				list.slice().forEach(function (h) {
					h.fn.apply(h.ctx, args);
				});
			return this;
		},
	};
	function Model(attrs) {
		this.attrs = extend({}, this.defaults, attrs);
		this.changed = [];
	}
	extend(Model.prototype, Events, {
		defaults: { done: false, title: 'none' },
		get: function (k) {
			return this.attrs[k];
		},
		set: function (k, v) {
			if (this.attrs[k] === v) return this;
			var old = this.attrs[k];
			this.attrs[k] = v;
			this.changed.push(k);
			return this.trigger('change', this, k, old).trigger('change:' + k, v);
		},
		toJSON: function () {
			return extend({}, this.attrs);
		},
	});
	function List() {
		this.items = [];
		this.length = 0;
	}
	extend(List.prototype, Events, {
		add: function (m) {
			var self = this;
			this.items.push(m);
			this.length = this.items.length;
			m.on('change', function (x, k) {
				self.trigger('item', x.get('title'), k);
			});
			return this.trigger('add', m);
		},
		pluck: function (k) {
			return this.items.map(function (m) {
				return m.get(k);
			});
		},
		where: function (q) {
			return this.items.filter(function (m) {
				for (var k in q) if (m.get(k) !== q[k]) return false;
				return true;
			});
		},
	});
	var plugins = {};
	return {
		Model: Model,
		List: List,
		version: '1.' + root,
		use: function (name, f) {
			plugins[name] = f(this);
			return this;
		},
		plugin: function (n) {
			return plugins[n];
		},
	};
})(4);

// What a cleanup, an error and a formula may be: a function, a text, or nothing at all.
function task(work) {
	const t = {
		cleanup: null,
		runs: 0,
		run() {
			finish(t);
			t.runs++;
			t.cleanup = work() || null;
		},
	};
	return t;
}
function finish(t) {
	if (t.cleanup) t.cleanup();
	t.cleanup = null;
}
class Short extends Error {
	constructor(need, have) {
		super(`need ${need}, have ${have}`);
		this.short = need - have;
	}
}
const tried = (work) => {
	try {
		return work();
	} catch ({ message, short }) {
		return { message, ...(short !== undefined && { short }) };
	}
};
const atom = (text) => (/^\d+$/.test(text) ? { value: +text } : { value: text });
class Formula {
	eval(e) {
		if ('value' in e) return e.value;
		const a = this.eval(e.a),
			b = this.eval(e.b);
		return (a || 0) + (b || 0);
	}
}
const at = (doc, path) =>
	path
		.split('/')
		.reduce((o, k) => (o !== null && typeof o === 'object' && k in o ? o[k] : undefined), doc);
function later() {
	const log = [];
	const t = task(() => {
		log.push('start');
		return () => log.push('stop ' + t.runs);
	});
	t.run();
	t.run();
	const quiet = task(() => {
		log.push('quiet');
	});
	quiet.run();
	quiet.run();
	console.log(log, t.runs);
	console.log(
		tried(() => {
			throw new Short(5, 2);
		}),
		tried(() => {
			throw new TypeError('no');
		}),
		tried(() => 'fine'),
	);
	const f = new Formula();
	console.log(
		f.eval({ a: atom('2'), b: atom('3') }),
		f.eval({ a: atom('x'), b: atom('1') }),
		f.eval({ a: atom(''), b: { a: atom('4'), b: atom('y') } }),
	);
	const rows = [1, [2, 3]];
	const doc = { rows, same: rows };
	rows.push(4);
	console.log(
		at(doc, 'rows/1/0'),
		at(doc, 'same/2'),
		at(doc, 'rows/9'),
		at(doc, 'rows/length'),
		at(doc, 'none/0'),
	);
}
exports.main = function () {
	var log = [],
		list = new Kit.List();
	list
		.on('add', function (m) {
			log.push('+' + m.get('title'));
		})
		.on('item', function (t, k) {
			log.push(t + '.' + k + this.length);
		});
	var a = new Kit.Model({ title: 'a' }),
		b = new Kit.Model();
	list.add(a).add(b);
	var f = function (v) {
		log.push('t=' + v);
	};
	a.on('change:title', f);
	a.set('title', 'aa').set('title', 'aa').set('done', true);
	a.off('change:title', f).set('title', 'z');
	console.log(log, list.pluck('title'), list.where({ done: true }).length, list.length);
	console.log(JSON.stringify(list.items), a.changed, b.changed, Kit.version);
	Kit.use('count', function (kit) {
		return {
			of: function (l) {
				return l instanceof kit.List ? l.length : -1;
			},
		};
	});
	console.log(Kit.plugin('count').of(list), Kit.plugin('count').of({}), Kit.plugin('no'));
	later();
};
