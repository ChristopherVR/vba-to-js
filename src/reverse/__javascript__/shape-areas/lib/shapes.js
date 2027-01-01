const { PI2 } = require('./maths');
let made = 0;
class Shape {
	constructor(name) {
		this.name = name;
		made++;
	}
	area() {
		return 0;
	}
}
exports.Circle = class extends Shape {
	constructor(r) {
		super('circle');
		this.r = r;
	}
	area() {
		return (PI2 / 2) * this.r ** 2;
	}
};
exports.Square = class Square extends Shape {
	constructor(a) {
		super('square');
		this.a = a;
	}
	area() {
		return this.a * this.a;
	}
};
exports.count = () => made;
