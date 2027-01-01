function A() {
	this.n = 1;
}
A.prototype.go = function (a, b) {
	return this.n + a + (b || 0);
};
function B() {
	A.call(this);
}
require('util').inherits(B, A);
B.prototype.go = function () {
	return 10 * A.prototype.go.apply(this, arguments);
};
exports.show = function () {
	console.log(new B().go(1, 2), new B().go(1));
};
