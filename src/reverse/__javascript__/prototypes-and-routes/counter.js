const debounceAll = (fs) => fs.map((f, i) => ({ i, run: (...a) => f(...a), calls: 0 }));
const counter = (() => {
	let n = 0;
	return {
		inc: () => ++n,
		reset() {
			n = 0;
			return this;
		},
		get value() {
			return n;
		},
	};
})();
exports.show = function () {
	const all = debounceAll([(a) => a + 1, (a, b) => a * b]);
	all.forEach((x) => {
		x.calls++;
	});
	console.log(
		all.map((x) => x.run(3, 4)),
		all.map((x) => x.calls),
	);
	counter.inc();
	counter.inc();
	console.log(counter.value, counter.reset().value, counter.inc());
};
