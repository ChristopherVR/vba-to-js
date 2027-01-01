class Shape {
	area() {
		return this.side() ** 2;
	}
	show() {
		return this.kind ? this.kind() + this.area() : 'plain';
	}
}
class Sq extends Shape {
	side() {
		return 3;
	}
	kind() {
		return 'sq';
	}
}
exports.show = function () {
	console.log(new Sq().show());
	try {
		console.log(new Shape().area());
	} catch (e) {
		console.log(e.name, e instanceof TypeError);
	}
	console.log(new Shape().show());
};
