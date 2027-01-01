class Shape {
	area() {
		throw new Error('abstract');
	}
	toString() {
		return `${this.constructor.name}(${this.area()})`;
	}
}
class Sq extends Shape {
	constructor(s) {
		super();
		this.s = s;
	}
	area() {
		return this.s ** 2;
	}
}
class Ci extends Shape {
	constructor(r) {
		super();
		Object.assign(this, { r });
	}
	area() {
		return +(Math.PI * this.r ** 2).toFixed(2);
	}
}

exports.show = function () {
	console.log([new Sq(2), new Ci(1)].map(String).join(' '), new Sq(3) instanceof Shape);
	try {
		new Shape().area();
	} catch ({ message }) {
		console.log(message);
	}
};
