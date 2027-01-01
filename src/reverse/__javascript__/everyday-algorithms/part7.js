function Emitter() {
	this.h = {};
}
Emitter.prototype = {
	constructor: Emitter,
	on: function (e, f) {
		(this.h[e] || (this.h[e] = [])).push(f);
		return this;
	},
	off: function (e, f) {
		this.h[e] = (this.h[e] || []).filter(function (g) {
			return g !== f;
		});
		return this;
	},
	fire: function (e) {
		var a = [].slice.call(arguments, 1),
			s = this;
		(this.h[e] || []).forEach(function (f) {
			f.apply(s, a);
		});
		return this;
	},
};

exports.show = function () {
	var e = new Emitter(),
		l = [];
	function f(x) {
		l.push('f' + x);
	}
	e.on('a', f)
		.on('a', function (x) {
			l.push('g' + x);
		})
		.fire('a', 1)
		.off('a', f)
		.fire('a', 2);
	console.log(l);
};
