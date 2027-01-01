const mixin = {
	log(m) {
		(this._l = this._l || []).push(m);
		return this;
	},
	dump() {
		return (this._l || []).join('|');
	},
};
class A {
	constructor() {
		this.v = 1;
	}
}
Object.assign(A.prototype, mixin);
exports.show = function () {
	const a = new A(),
		b = new A();
	a.log('x').log('y');
	console.log(a.dump(), b.dump() === '', a.v);
};
