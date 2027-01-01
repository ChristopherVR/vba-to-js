var obs = {
	subs: [],
	sub: function (f, ctx) {
		this.subs.push({ f: f, ctx: ctx });
	},
	pub: function () {
		var a = arguments;
		this.subs.forEach(function (s) {
			s.f.apply(s.ctx, a);
		});
	},
};
exports.show = function () {
	obs.sub(
		function (x) {
			this.total = (this.total || 0) + x;
			console.log(this.id, this.total);
		},
		{ id: 'c1' },
	);
	obs.pub(4);
	obs.pub(5);
};
