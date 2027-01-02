'use strict';
const shape = require('./shape');

// An object made from one of another file, with members of its own.
const square = Object.create(shape);
square.side = 2;
square.area = function () {
	return this.side * this.side;
};

const circle = {
	__proto__: shape,
	name: 'circle',
	radius: 3,
	area() {
		return this.radius * 3;
	},
};

const base = {
	greet() {
		return 'hi ' + this.who();
	},
	who() {
		return 'base';
	},
};
const child = Object.create(base);
child.who = function () {
	return 'child';
};
child.greet = function () {
	return base.greet.call(this) + '!';
};
const loud = {
	greet() {
		return super.greet().toUpperCase();
	},
};
Object.setPrototypeOf(loud, base);

// A maker that keeps the methods apart.
function Stack() {
	const made = Object.create(Stack.methods);
	made.items = [];
	return made;
}
Stack.methods = {
	push(item) {
		this.items.push(item);
		return this;
	},
	size() {
		return this.items.length;
	},
};

class Point {
	constructor(x, y) {
		this.x = x;
		this.y = y;
	}
	length() {
		return Math.sqrt(this.x * this.x + this.y * this.y);
	}
	static from(data) {
		return Object.assign(Object.create(Point.prototype), data);
	}
}

const person = Object.create(
	{
		full() {
			return this.first + ' ' + this.last;
		},
	},
	{ first: { value: 'Ann' }, last: { value: 'Lee', writable: true } },
);

// Scopes of a small language: each finds in the one around it what it lacks.
function Scope(parent) {
	this.vars = Object.create(parent ? parent.vars : null);
}
Scope.prototype.define = function (name, value) {
	this.vars[name] = value;
};
Scope.prototype.lookup = function (name) {
	if (name in this.vars) return this.vars[name];
	throw new Error(name + ' is not defined');
};

const defaults = { color: 'red', size: 1 };

exports.main = function () {
	const big = square.named('big');
	big.side = 5;
	console.log(big.describe(), '/', square.describe(), '/', shape.named('plain').describe());
	console.log(circle.describe(), shape.isPrototypeOf(big), Object.getPrototypeOf(big) === square);

	console.log(base.greet(), child.greet(), loud.greet());
	console.log(Stack().push(1).push(2).size(), Stack().size());

	const point = Point.from({ x: 3, y: 4 });
	console.log(point.length(), point instanceof Point);
	person.last = 'Poe';
	console.log(person.full());

	const outer = new Scope();
	outer.define('x', 1);
	const inner = new Scope(outer);
	inner.define('y', 2);
	console.log(inner.lookup('x') + inner.lookup('y'));
	outer.define('x', 10);
	console.log(inner.lookup('x'));
	inner.define('x', 5);
	console.log(outer.lookup('x'), inner.lookup('x'), Object.keys(inner.vars).join());
	try {
		outer.lookup('y');
	} catch (e) {
		console.log(e.message);
	}

	const options = Object.create(defaults);
	options.size = 5;
	console.log(options.color, options.size, 'color' in options, options.hasOwnProperty('color'));
	delete options.size;
	console.log(options.size, JSON.stringify(options));
};
