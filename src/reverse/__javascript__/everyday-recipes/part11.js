var counter = (function () {
	var n = 0;
	return {
		inc: function () {
			return ++n;
		},
		reset: function () {
			n = 0;
		},
		get value() {
			return n;
		},
	};
})();

exports.show = function () {
	counter.inc();
	counter.inc();
	console.log(counter.value);
	counter.reset();
	console.log(counter.value, counter.inc());
};
