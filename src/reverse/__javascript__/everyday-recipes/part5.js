var Shape = {
	area: function () {
		return 0;
	},
	describe: function () {
		return this.name + ' ' + this.area();
	},
};
function circle(r) {
	var c = Object.create(Shape);
	c.name = 'circle';
	c.area = function () {
		return 3 * r * r;
	};
	return c;
}

exports.show = function () {
	console.log(circle(2).describe());
};
