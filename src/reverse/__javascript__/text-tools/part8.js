const debounce = (fn, ms) => {
	let t;
	return function (...a) {
		clearTimeout(t);
		t = setTimeout(() => fn.apply(this, a), ms);
	};
};
exports.show = function () {
	let n = 0;
	const f = debounce((x) => {
		n += x;
	}, 5);
	f(1);
	f(2);
	f(3);
	return new Promise((r) => setTimeout(r, 20)).then(() => console.log(n));
};
