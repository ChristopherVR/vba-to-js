function A(x) {
	this.x = x;
}
const D = { a: 1, l: [1] };
A.defaults = D;
A.prototype.g = function () {
	return this.x;
};
A.zero = new A(0);
A.sum = D.a + 4;
A.n = 3;
exports.show = function () {
	console.log(A.defaults, A.zero.g(), A.sum, A.n);
	A.defaults.a = 9;
	console.log(D.a);
};
