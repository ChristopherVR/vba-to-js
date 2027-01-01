function Shape(n) {
	this.name = n;
}
Shape.prototype.describe = function () {
	return this.name + ':' + this.area() + ':' + this.sides;
};
function Sq(s) {
	Shape.call(this, 'sq');
	this.s = s;
	this.sides = 4;
}
Sq.prototype = Object.create(Shape.prototype);
Sq.prototype.area = function () {
	return this.s * this.s;
};
function Ci(r) {
	Shape.call(this, 'ci');
	this.r = r;
	this.sides = 0;
}
Ci.prototype = Object.create(Shape.prototype);
Ci.prototype.area = function () {
	return 3 * this.r;
};
exports.show = function () {
	console.log(
		[new Sq(3), new Ci(2)].map(function (s) {
			return s.describe();
		}),
	);
};
