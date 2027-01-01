const debounceAll = (obs) => {
	const subs = new Set();
	return {
		subscribe(f) {
			subs.add(f);
			return () => subs.delete(f);
		},
		next(v) {
			subs.forEach((f) => f(v));
		},
		get count() {
			return subs.size;
		},
	};
};

exports.show = function () {
	const o = debounceAll(),
		seen = [];
	const un = o.subscribe((v) => seen.push(v));
	o.subscribe((v) => seen.push(v * 10));
	o.next(1);
	un();
	o.next(2);
	console.log(seen, o.count);
};
