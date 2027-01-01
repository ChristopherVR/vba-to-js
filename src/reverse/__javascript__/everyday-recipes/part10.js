function Point(x, y) {
	if (!(this instanceof Point)) return new Point(x, y);
	this.x = x || 0;
	this.y = y || 0;
}
Point.prototype.plus = function (o) {
	return Point(this.x + o.x, this.y + o.y);
};
Point.prototype.toString = function () {
	return '(' + this.x + ',' + this.y + ')';
};

exports.show = function () {
	console.log('' + Point(1, 2).plus(new Point(3)), String(new Point()));
};
