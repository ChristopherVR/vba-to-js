var Emitter = {
	init: function () {
		this.h = {};
		return this;
	},
	on: function (e, f) {
		(this.h[e] = this.h[e] || []).push(f);
		return this;
	},
	emit: function (e) {
		var args = [].slice.call(arguments, 1);
		(this.h[e] || []).forEach(function (f) {
			f.apply(null, args);
		});
		return this;
	},
};
function extend(t) {
	for (var i = 1; i < arguments.length; i++)
		for (var k in arguments[i]) if (arguments[i].hasOwnProperty(k)) t[k] = arguments[i][k];
	return t;
}
exports.show = function () {
	var log = [];
	var e = Object.create(Emitter).init();
	e.on('a', function (x, y) {
		log.push(x + y);
	}).on('a', function (x) {
		log.push(x * 10);
	});
	e.emit('a', 1, 2).emit('b');
	console.log(log, extend({}, { a: 1 }, { b: 2, a: 3 }));
};
