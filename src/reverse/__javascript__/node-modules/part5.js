const util = require('util');
function A() {
	this.a = 1;
}
A.prototype.hi = function () {
	return 'hi' + this.a;
};
function B2() {
	A.call(this);
}
util.inherits(B2, A);
const same = (x, y) => util.isDeepStrictEqual(x, y);
exports.show = function () {
	console.log(new B2().hi(), same([1], [1]));
};
