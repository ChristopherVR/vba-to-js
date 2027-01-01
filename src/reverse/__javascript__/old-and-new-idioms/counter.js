var counter = (function () {
	var n = 0,
		subs = [];
	function fire() {
		for (var i = 0; i < subs.length; i++) subs[i].call(null, n);
	}
	return {
		inc: function (by) {
			n += by === undefined ? 1 : by;
			fire();
			return this;
		},
		on: function (f) {
			subs.push(f);
			return function () {
				subs.splice(subs.indexOf(f), 1);
			};
		},
	};
})();
exports.show = function () {
	var seen = [];
	var off = counter.on(function (n) {
		seen.push(n);
	});
	counter.inc().inc(5);
	off();
	counter.inc();
	console.log(seen, seen.length);
};
