class I {
	a(d = null) {
		const v = d;
		return v;
	}
	b(d = null) {
		const v = this.x ?? d;
		return v;
	}
	c(d = null) {
		return d || 'none';
	}
	e(d = null) {
		if (d === null) d = 5;
		return d;
	}
}
exports.show = function () {
	const i = new I();
	console.log(i.a(), i.a(3), i.a('t'), i.b(), i.b(2), i.c(), i.c(4), i.e(), i.e(6));
};
