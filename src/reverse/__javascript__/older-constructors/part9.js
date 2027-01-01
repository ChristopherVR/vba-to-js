function Shape(n) {
	this.n = n;
}
Shape.prototype.area = function () {
	return 0;
};
function Sq(s) {
	Shape.call(this, 'sq');
	this.s = s;
}
Sq.prototype = Object.create(Shape.prototype, { constructor: { value: Sq } });
Sq.prototype.area = function () {
	return this.s * this.s + Shape.prototype.area.call(this);
};
exports.show = function () {
	const q = new Sq(3);
	console.log(q.area(), q.n, q instanceof Shape, q.constructor === Sq);
};
