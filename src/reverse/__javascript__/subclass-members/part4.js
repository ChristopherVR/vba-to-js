class Base {
	constructor() {
		this.init();
	}
	show() {
		return this.items ? this.items.join() : 'none';
	}
}
class A extends Base {
	init() {
		this.items = [1, 2];
	}
}
class B2 extends Base {
	init() {}
}
exports.show = function () {
	console.log(new A().show(), new B2().show());
};
