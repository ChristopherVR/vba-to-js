'use strict';
const { parse } = require('./lib/parser');
const { createRunner } = require('./lib/interp');
const programs = {
	fib: 'fn fib(n) { if n < 2 { return n; } return fib(n - 1) + fib(n - 2); } print fib(9);',
	loop: 'let i = 0; let s = "";\nwhile i < 5 { if i % 2 == 0 { s = s + i; } else { s = s + "-"; } i = i + 1; } print s;',
	closure:
		'fn mk(a) { fn add(b) { return a + b; } return add; } let f = mk(3); print f(4) * 2; print !(1 == 1) || 7;',
	bad: 'let x = 1;\nlet y 2;',
	missing: 'print zz;',
	odd: 'let a = 1 # 2;',
};
exports.main = function () {
	for (const [name, src] of Object.entries(programs)) {
		const lines = [];
		const r = createRunner((s) => lines.push(s));
		try {
			r.run(parse(src));
			console.log(name, lines, r.steps);
		} catch (e) {
			console.log(name, e.name + ': ' + e.message);
		}
	}
};
