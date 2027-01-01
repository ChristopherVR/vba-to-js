// Short pieces of everyday JavaScript, each in a function of its own.
function part1() {
	var args = [3, 9, 2];
	console.log(
		Math.max.apply(null, args),
		Math.min.apply(Math, args),
		Array.isArray(args),
		Array.apply(null, Array(3)).map(function (_, i) {
			return i;
		}),
	);
}
function part2() {
	var key = 'dyn';
	var ob = { [key]: 1, 'a-b': 2, 3: 'three' };
	console.log(ob, ob['a-b'], ob[3]);
	delete ob['a-b'];
	console.log(Object.keys(ob).length);
}
function part3() {
	var store = {
		items: [],
		add: function (x) {
			this.items.push(x);
			return this;
		},
		count: function () {
			return this.items.length;
		},
	};
	store.add(1).add(2);
	console.log(store.count(), store.items);
}
function part4() {
	function Person(n) {
		this.name = n;
	}
	Person.prototype.greet = function (o) {
		return 'Hi ' + o.name + ', I am ' + this.name;
	};
	var a = new Person('A'),
		b = new Person('B');
	console.log(a.greet(b), a.greet.call(b, a));
	var g = a.greet.bind(b);
	console.log(g(a));
}
function part5() {
	var html = '';
	var rows = [
		['a', 1],
		['b', 2],
	];
	for (var r in rows) {
		html += '<tr>';
		for (var c in rows[r]) html += '<td>' + rows[r][c] + '</td>';
		html += '</tr>';
	}
	console.log(html);
}
function part6() {
	function debounce(fn, n) {
		var calls = 0;
		return function () {
			calls++;
			if (calls % n === 0) fn.apply(this, arguments);
		};
	}
	var hits = [];
	var d = debounce(function (x, y) {
		hits.push(x + y);
	}, 2);
	d(1, 1);
	d(2, 2);
	d(3, 3);
	d(4, 4);
	console.log(hits);
}
function part7() {
	function deepEqual(a, b) {
		if (a === b) return true;
		if (typeof a !== 'object' || typeof b !== 'object' || a == null || b == null) return false;
		var ka = Object.keys(a),
			kb = Object.keys(b);
		if (ka.length !== kb.length) return false;
		for (var i = 0; i < ka.length; i++) if (!deepEqual(a[ka[i]], b[ka[i]])) return false;
		return true;
	}
	console.log(
		deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }),
		deepEqual({ a: 1 }, { a: 2 }),
		deepEqual([1], [1, 2]),
	);
}
function part8() {
	function flatten(a) {
		return a.reduce(function (acc, x) {
			return acc.concat(Array.isArray(x) ? flatten(x) : x);
		}, []);
	}
	console.log(flatten([1, [2, [3, [4]], 5]]));
}
function part9() {
	var counts = {};
	'hello world'.split('').forEach(function (ch) {
		if (ch !== ' ') counts[ch] = (counts[ch] || 0) + 1;
	});
	var keys = Object.keys(counts).sort(function (x, y) {
		return counts[y] - counts[x] || (x < y ? -1 : 1);
	});
	console.log(keys.slice(0, 3), counts.l);
}
function part10() {
	var Mod = Mod || {};
	Mod.util = {
		sq: function (n) {
			return n * n;
		},
	};
	Mod.VERSION = 2;
	console.log(Mod.util.sq(4), Mod.VERSION);
}
function part11() {
	function Vec(x, y) {
		this.x = x;
		this.y = y;
	}
	Vec.prototype = {
		constructor: Vec,
		plus: function (o) {
			return new Vec(this.x + o.x, this.y + o.y);
		},
		len: function () {
			return Math.sqrt(this.x * this.x + this.y * this.y);
		},
		toString: function () {
			return '(' + this.x + ',' + this.y + ')';
		},
	};
	console.log(new Vec(1, 2).plus(new Vec(2, 2)).len(), '' + new Vec(1, 2));
}
function part12() {
	var q = [];
	for (var i = 0; i < 3; i++) {
		(function (n) {
			q.push(function () {
				return n * 10;
			});
		})(i);
	}
	console.log(
		q.map(function (f) {
			return f();
		}),
	);
	var w = [];
	for (var i = 0; i < 3; i++)
		w.push(function () {
			return i;
		});
	console.log(
		w.map(function (f) {
			return f();
		}),
	);
}
function part13() {
	function parse(s) {
		var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s);
		return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
	}
	console.log(parse('2020-05-06'), parse('x'));
}
function part14() {
	var t = 'a,b;c';
	console.log(
		t.split(/[,;]/),
		t.replace(',', function (m) {
			return '[' + m + ']';
		}),
		t.toUpperCase().indexOf('C'),
		t.search(/;/),
		'x'.charCodeAt(0),
		String.fromCharCode(65, 66),
	);
}
function part15() {
	var users = [
		{ n: 'Bo', r: ['admin', 'dev'] },
		{ n: 'Al', r: [] },
	];
	var by = users.reduce(function (acc, u) {
		u.r.forEach(function (r) {
			(acc[r] || (acc[r] = [])).push(u.n);
		});
		return acc;
	}, {});
	console.log(
		by,
		users.filter(function (u) {
			return u.r.length;
		}).length,
	);
}
function part16() {
	function retry(n, f) {
		try {
			return f(n);
		} catch (e) {
			if (n > 2) throw e;
			return retry(n + 1, f);
		}
	}
	console.log(
		retry(0, function (n) {
			if (n < 2) throw 'bad ' + n;
			return 'ok ' + n;
		}),
	);
	try {
		retry(0, function () {
			throw { code: 7 };
		});
	} catch (e) {
		console.log(e.code);
	}
}
function part17() {
	var i = 10;
	do {
		i -= 3;
	} while (i > 0);
	console.log(i, i++ + ++i, i);
	var z = (1, 2, 3);
	console.log(z, void 0, !!'' || 'dflt', null && 1, 'a' && 'b');
}
function part18() {
	function Tree(v) {
		this.v = v;
		this.l = this.r = null;
	}
	Tree.prototype.insert = function (v) {
		var s = v < this.v ? 'l' : 'r';
		if (this[s]) this[s].insert(v);
		else this[s] = new Tree(v);
		return this;
	};
	Tree.prototype.walk = function (f) {
		if (this.l) this.l.walk(f);
		f(this.v);
		if (this.r) this.r.walk(f);
	};
	var out = [];
	new Tree(5)
		.insert(2)
		.insert(8)
		.insert(1)
		.walk(function (v) {
			out.push(v);
		});
	console.log(out);
}
exports.main = function () {
	part1();
	part2();
	part3();
	part4();
	part5();
	part6();
	part7();
	part8();
	part9();
	part10();
	part11();
	part12();
	part13();
	part14();
	part15();
	part16();
	part17();
	part18();
};
