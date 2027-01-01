const o = {
	make() {
		const s = new Set();
		s.add(1);
		return s;
	},
};
const g = (xs) => {
	let m = new Map();
	if (xs) m = null;
	return m;
};
exports.show = function () {
	console.log(o.make(), g(0), g(1));
};
