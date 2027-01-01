var rec = {
	depth: function (t) {
		var self = this;
		return (
			1 +
			(t.kids || []).reduce(function (m, k) {
				return Math.max(m, self.depth(k));
			}, 0)
		);
	},
};
exports.show = function () {
	console.log(rec.depth({ kids: [{}, { kids: [{}] }] }));
};
