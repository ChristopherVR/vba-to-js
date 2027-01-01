class Money {
	constructor(n) {
		this.n = n;
	}
	[Symbol.toPrimitive](h) {
		return h === 'string' ? `$${this.n}` : this.n;
	}
}
class V {
	constructor(n) {
		this.n = n;
	}
	valueOf() {
		return this.n;
	}
}
exports.show = function () {
	console.log(new V(2) + new V(3), new V(5) > new V(4), `${new Money(3)}`, +new Money(4));
};
