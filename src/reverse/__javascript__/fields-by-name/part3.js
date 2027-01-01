class A {
	constructor() {
		this.l = [1];
		this.n = 0;
	}
	add(v) {
		this.l.push(v);
		this.n++;
		return this;
	}
	put(k, v) {
		this[k] = v;
		return v;
	}
	swap() {
		this.l = [0];
		return this;
	}
}
exports.show = function () {
	const a = new A();
	console.log(a.l, a.n, a.add(2).l, a.n);
	console.log(a.n, a.put('n', 9), a.n);
	console.log(a.l, a.swap().l, a.l);
	console.log(a.l, a.put('l', [4]), a.l);
};
