// Undeclared types all the way.
function parseCsv(text, opts) {
	opts = opts || {};
	var sep = opts.sep || ',';
	return text
		.split('\n')
		.filter(function (l) {
			return l.trim();
		})
		.map(function (l) {
			return l.split(sep);
		});
}
function table(rows) {
	var widths = [];
	rows.forEach(function (r) {
		r.forEach(function (c, i) {
			widths[i] = Math.max(widths[i] || 0, c.length);
		});
	});
	return rows
		.map(function (r) {
			return r
				.map(function (c, i) {
					return (c + '          ').slice(0, widths[i]);
				})
				.join(' | ');
		})
		.join('\n');
}
function memoize(fn) {
	var cache = {};
	return function (n) {
		return n in cache ? cache[n] : (cache[n] = fn(n));
	};
}
var fib = memoize(function (n) {
	return n < 2 ? n : fib(n - 1) + fib(n - 2);
});
exports.main = function () {
	var rows = parseCsv('name,qty\nbolt,10\n\nnut,5');
	console.log(table(rows));
	var sum = 0;
	for (var i = 1; i < rows.length; i++) sum += +rows[i][1];
	console.log(sum, parseCsv('a;b', { sep: ';' })[0].length, fib(30));
	var o = { a: 1 };
	o.b = 2;
	delete o.a;
	console.log(o, typeof o.a, o.c === undefined);
	var d = null;
	console.log(d == undefined, d === undefined, '5' == 5, 0 == '', [] == false);
};
