class A {
	constructor() {
		this.l = [];
	}
	add(x) {
		this.l.push(x);
		return this;
	}
}
exports.show = function () {
	const a = new A();
	a.add(1);
	console.log(a.l, a.add(2).l);
};
