// Matrix and queue helpers as plain objects with closures
var Matrix = {
	make: function (r, c, f) {
		var m = [];
		for (var i = 0; i < r; i++) {
			m[i] = [];
			for (var j = 0; j < c; j++) m[i][j] = typeof f === 'function' ? f(i, j) : f || 0;
		}
		return m;
	},
	mul: function (a, b) {
		return Matrix.make(a.length, b[0].length, function (i, j) {
			var s = 0;
			for (var k = 0; k < b.length; k++) s += a[i][k] * b[k][j];
			return s;
		});
	},
	identity: function (n) {
		return this.make(n, n, function (i, j) {
			return i === j ? 1 : 0;
		});
	},
	transpose: function (a) {
		return a[0].map(function (_, i) {
			return a.map(function (r) {
				return r[i];
			});
		});
	},
};
function createQueue(limit) {
	var data = [],
		waiting = 0;
	return {
		push: function (x) {
			if (limit && data.length >= limit) {
				waiting++;
				return false;
			}
			data.push(x);
			return true;
		},
		pop: function () {
			return data.shift();
		},
		get size() {
			return data.length;
		},
		stats: function () {
			return { size: data.length, waiting: waiting };
		},
	};
}
exports.main = function () {
	var a = [
		[1, 2],
		[3, 4],
	];
	console.log(Matrix.mul(a, Matrix.identity(2)), Matrix.transpose([[1, 2, 3]]));
	console.log(JSON.stringify(Matrix.make(2, 2)), JSON.stringify(Matrix.mul(a, a)));
	var q = createQueue(2);
	console.log(q.push('a'), q.push('b'), q.push('c'), q.pop(), q.size, q.stats());
	var grid = Matrix.make(3, 3, '.');
	grid[1][1] = '#';
	console.log(
		grid
			.map(function (r) {
				return r.join('');
			})
			.join('\n'),
	);
};
