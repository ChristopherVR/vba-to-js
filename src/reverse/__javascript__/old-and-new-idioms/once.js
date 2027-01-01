const once = (f) => {
	let r,
		done = false;
	return (...a) => (done ? r : ((done = true), (r = f(...a))));
};
const debounceLog = [];
exports.show = function () {
	const g = once((a, b) => ({ sum: a + b }));
	console.log(g(1, 2), g(5, 5), g() === g());
	let t;
	const keep = (o) => {
		if (t && t.id === o.id) return 'same';
		t = o;
		return 'new';
	};
	console.log(keep({ id: 1 }), keep({ id: 1 }), keep({ id: 2 }));
};
