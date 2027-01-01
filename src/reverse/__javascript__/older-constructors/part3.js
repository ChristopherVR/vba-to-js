class I {
	constructor() {
		this.s = {};
	}
	get(s, k, d = null) {
		return this.s[s]?.[k] ?? d;
	}
}
exports.show = function () {
	const i = new I();
	i.s.a = { b: 1 };
	console.log(i.get('a', 'b'), i.get('a', 'c', 2), i.get('x', 'c'));
};
