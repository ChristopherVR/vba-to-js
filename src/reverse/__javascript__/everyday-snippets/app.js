// Short pieces of everyday JavaScript, each in a function of its own.
function part1() {
	var a = [3, 1, 2];
	a.sort(function (x, y) {
		return x - y;
	});
	console.log(a, a.length, a.indexOf(2));
	a.length = 0;
	console.log(a.length);
}
function part2() {
	var o = {};
	o['x'] = 1;
	o.y = { z: [1, 2] };
	for (var k in o) console.log(k, typeof o[k]);
	console.log(o.y.z[1], 'x' in o, o.w);
}
function part3() {
	function f(x) {
		if (typeof x === 'function') return f(x());
		if (x instanceof Array) return x.map(f);
		if (typeof x === 'object' && x) return Object.keys(x).length;
		return x;
	}
	console.log(
		f(function () {
			return 5;
		}),
		f([1, 'a', { q: 1 }]),
		f(null),
	);
}
function part4() {
	function add(a, b) {
		b = b || 10;
		return a + b;
	}
	console.log(add(1), add(1, 2), add('a', 'b'), add('a'));
}
function part5() {
	var s = '';
	for (var i = 0, j = 5; i < j; i++, j--) s += i + ':' + j + ' ';
	console.log(s);
	var n = 5;
	while (n--) {
		if (n === 2) continue;
		if (n === 0) break;
		s = n + s;
	}
	console.log(s);
}
function part6() {
	var c = (function () {
		var n = 0;
		return function () {
			return ++n;
		};
	})();
	c();
	c();
	console.log(c());
}
function part7() {
	var x = '5',
		y = 3;
	console.log(x + y, x - y, x * y, +x + y, x + y * 2, -x);
}
function part8() {
	var d = new Date(2020, 0, 31);
	d.setMonth(d.getMonth() + 1);
	console.log(d.getMonth(), d.getDate(), d.getFullYear());
}
function part9() {
	switch (typeof null) {
		case 'object':
			console.log('obj');
		default:
			console.log('fall');
			break;
		case 'x':
			console.log('no');
	}
}
function part10() {
	var str = 'The quick brown fox';
	console.log(
		str
			.split(' ')
			.map(function (w) {
				return w.charAt(0).toUpperCase() + w.substr(1);
			})
			.join(' '),
		str.replace(/o/g, '0'),
		str.match(/\w+/g).length,
		str.substring(4, 9),
	);
}
function part11() {
	function Shape() {}
	Shape.prototype.area = function () {
		return 0;
	};
	function Sq(a) {
		this.a = a;
	}
	Sq.prototype = new Shape();
	Sq.prototype.area = function () {
		return this.a * this.a;
	};
	var l = [new Shape(), new Sq(3)];
	for (var i = 0; i < l.length; i++) console.log(l[i].area(), l[i] instanceof Shape);
}
function part12() {
	var m = [
		[1, 2],
		[3, 4],
	];
	var t = m[0].map(function (_, i) {
		return m.map(function (r) {
			return r[i];
		});
	});
	console.log(t, JSON.stringify({ t: t, u: undefined, n: null }));
}
function part13() {
	console.log(
		parseInt('42px', 10),
		parseFloat('3.5kg'),
		Number(''),
		Number('0x1f'),
		isNaN('abc'),
		(12.345).toFixed(1),
		(255).toString(16),
		~~7.9,
		(7 / 2) | 0,
	);
}
function part14() {
	var arr = [1, 2, 3, 4, 5];
	console.log(
		arr.slice(-2),
		arr.splice(1, 2),
		arr,
		arr.concat([9], 8),
		arr.reverse(),
		arr.some(function (v) {
			return v > 4;
		}),
	);
}
function part15() {
	function outer() {
		return inner();
		function inner() {
			return 'hoisted';
		}
	}
	console.log(outer());
	console.log(typeof later, later);
	var later = 1;
}
function part16() {
	label: for (var i = 0; i < 3; i++)
		for (var j = 0; j < 3; j++) {
			if (j === 1) continue label;
			if (i === 2) break label;
			console.log(i, j);
		}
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
};
