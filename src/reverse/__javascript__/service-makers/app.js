'use strict';
// Dependency injection in the style of older packages: a container is handed a class, and makes an
// object of it with `Object.create(Ctor.prototype)` and `Ctor.apply(o, arguments)`.
function Container(parent) {
	this.parent = parent;
	this.defs = Object.create(null);
	this.made = Object.create(null);
	this.path = [];
}
Container.prototype = {
	constructor: Container,
	value: function (name, v) {
		return this.factory(name, function () {
			return v;
		});
	},
	factory: function (name, fn, opts) {
		this.defs[name] = { fn: fn, deps: fn.$inject || [], life: (opts && opts.life) || 'single' };
		return this;
	},
	service: function (name, Ctor) {
		var f = function () {
			var o = Object.create(Ctor.prototype);
			Ctor.apply(o, arguments);
			return o;
		};
		f.$inject = Ctor.$inject;
		return this.factory(name, f);
	},
	get: function (name) {
		if (name in this.made) return this.made[name];
		var def = this.defs[name];
		if (!def) {
			if (this.parent) return this.parent.get(name);
			throw new Error(
				'Unknown: ' +
					name +
					(this.path.length ? ' <- ' + this.path.slice().reverse().join(' <- ') : ''),
			);
		}
		if (this.path.indexOf(name) !== -1)
			throw new Error('Cycle: ' + this.path.concat(name).join(' -> '));
		this.path.push(name);
		try {
			var self = this;
			var v = def.fn.apply(
				null,
				def.deps.map(function (d) {
					return self.get(d);
				}),
			);
			if (def.life === 'single') this.made[name] = v;
			return v;
		} finally {
			this.path.pop();
		}
	},
	child: function () {
		return new Container(this);
	},
};
function Logger(prefix) {
	this.prefix = prefix;
	this.lines = [];
}
Logger.$inject = ['prefix'];
Logger.prototype.log = function (s) {
	this.lines.push(this.prefix + s);
	return this.lines.length;
};
function Repo(logger, seed) {
	this.logger = logger;
	this.rows = seed.slice();
}
Repo.$inject = ['logger', 'seed'];
Repo.prototype.add = function (x) {
	this.logger.log('add ' + x);
	return this.rows.push(x);
};
// (Only handed on, never made by its name.)
function Clock(start) {
	this.now = start;
}
Clock.$inject = ['seed'];
function construct(C, args) {
	var o = Object.create(C.prototype),
		r = C.apply(o, args);
	return (typeof r === 'object' && r) || o;
}

exports.main = function () {
	console.log(construct(Clock, [7]).now, construct(Logger, ['- ']).log('x'), Clock.$inject);
	var n = 0;
	var next = function () {
		return ++n;
	};
	var make = function (a, b) {
		return a.v + b.v;
	};
	make.$inject = ['a', 'b'];
	var loop = function (x) {
		return x;
	};
	loop.$inject = ['loop2'];
	var loop2 = function (x) {
		return x;
	};
	loop2.$inject = ['loop'];
	var c = new Container()
		.value('prefix', '> ')
		.value('seed', [1, 2])
		.service('logger', Logger)
		.service('repo', Repo)
		.factory('id', next, { life: 'each' })
		.factory('loop', loop)
		.factory('loop2', loop2)
		.factory('sum', make)
		.value('a', { v: 1 });
	console.log(
		c.get('repo').add(3),
		c.get('repo').add(4),
		c.get('repo') === c.get('repo'),
		c.get('logger').lines,
		c.get('repo').rows,
		c.get('id'),
		c.get('id'),
		c.get('repo') instanceof Repo,
	);
	['loop', 'sum', 'zzz'].forEach(function (k) {
		try {
			c.get(k);
		} catch (e) {
			console.log(e.message);
		}
	});
	var d = c.child().value('b', { v: 5 }).value('prefix', '# ');
	d.factory('sum', make);
	console.log(
		d.get('sum'),
		d.get('prefix'),
		d.get('logger') === c.get('logger'),
		Object.keys(c.made).sort().join(),
	);
};
