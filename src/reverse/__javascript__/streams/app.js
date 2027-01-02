'use strict';
// Small streams in the style of older packages: a copy of `inherits`, `super_`, and a function that is
// kept in a field and asks for its `this`.
var util = {
	inherits: function (C, P) {
		C.super_ = P;
		C.prototype = Object.create(P.prototype, {
			constructor: { value: C, enumerable: false, writable: true, configurable: true },
		});
	},
};
function Stream() {
	this._events = {};
}
Stream.prototype.on = function (n, f) {
	(this._events[n] = this._events[n] || []).push(f);
	return this;
};
Stream.prototype.emit = function (n) {
	var args = [].slice.call(arguments, 1),
		self = this;
	(this._events[n] || []).slice().forEach(function (f) {
		f.apply(self, args);
	});
	return !!this._events[n];
};
Stream.prototype.pipe = function (to) {
	this.on('data', function (d) {
		to.write(d);
	});
	this.on('end', function () {
		to.end();
	});
	return to;
};
function Transform(fn, flush) {
	if (!(this instanceof Transform)) return new Transform(fn, flush);
	Transform.super_.call(this);
	this.fn = fn;
	this.flush = flush;
	this.count = 0;
}
util.inherits(Transform, Stream);
Transform.prototype.write = function (d) {
	this.count++;
	var out = this.fn(d);
	if (out !== undefined) this.emit('data', out);
	return true;
};
Transform.prototype.end = function (d) {
	if (arguments.length) this.write(d);
	if (this.flush) this.flush();
	this.emit('end');
};
function lines() {
	var rest = '';
	return Transform(
		function (c) {
			var parts = (rest + c).split('\n');
			rest = parts.pop();
			for (var i = 0; i < parts.length; i++) this.emit('data', parts[i]);
		},
		function () {
			if (rest) this.emit('data', rest);
		},
	);
}
function csv(opts) {
	opts = opts || {};
	var sep = opts.sep || ',',
		head = null;
	return Transform(function (l) {
		var cells = l.split(sep).map(function (x) {
			return x.trim();
		});
		if (!head) {
			head = cells;
			return;
		}
		return head.reduce(function (o, k, i) {
			o[k] = isNaN(cells[i]) || cells[i] === '' ? cells[i] : Number(cells[i]);
			return o;
		}, {});
	});
}
// (The program has a function of its own under the name of one that it gives out.)
function total(rows) {
	return rows.reduce(function (sum, r) {
		return sum + r.n;
	}, 0);
}
exports.total = function (rows) {
	return 'total ' + total(rows);
};

exports.main = function () {
	var src = new Stream(),
		rows = [],
		ended = 0,
		l = lines(),
		c = csv({ sep: ';' });
	src
		.pipe(l)
		.pipe(c)
		.pipe(
			Transform(function (r) {
				if (r.n > 1) return r;
			}),
		)
		.on('data', function (r) {
			rows.push(r);
		})
		.on('end', function () {
			ended++;
		});
	'name; n\nAn|n;1\nBo|b; 2\n|Cy;30|'.split('|').forEach(function (x) {
		src.emit('data', x);
	});
	src.emit('end');
	console.log(rows, ended, l.count, c.count, c instanceof Stream, src.emit('nope'));
	console.log(exports.total(rows));
};
