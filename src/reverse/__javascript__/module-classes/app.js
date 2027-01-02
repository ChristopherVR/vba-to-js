'use strict';
// Classes that a function which runs once gives out, and static members asked of a class as a value.

const shop = (() => {
	const RATE = 2;
	let made = 0;
	class OutOfStock extends Error {
		constructor(name, wanted) {
			super(`no ${wanted} of ${name}`);
			this.name = 'OutOfStock';
			this.wanted = wanted;
		}
	}
	class Item {
		constructor(name, count) {
			this.name = name;
			this.count = count;
			made++;
		}

		get worth() {
			return this.count * RATE;
		}

		take(count) {
			if (count > this.count) throw new OutOfStock(this.name, count);
			this.count -= count;
			return this;
		}
	}
	const items = {};
	return {
		Item,
		OutOfStock,
		add: (name, count) => (items[name] = new Item(name, count)),
		find: (name) => items[name],
		made: () => made,
	};
})();

// As it was written before classes, with what it is given.
const widgets = (function (settings, step) {
	var last = 0;
	function Widget(label) {
		this.label = label;
		this.id = last += step;
	}
	Widget.prototype.show = function () {
		return settings.prefix + this.label + this.id;
	};
	return {
		Widget: Widget,
		count: function () {
			return last / step;
		},
	};
})({ prefix: '#' }, 10);

const last = 'a name of the file';

// Two functions with a class of the same name.
const makeDog = () => {
	class Animal {
		speak() {
			return 'woof';
		}
	}
	return Animal;
};
const makeCat = () => {
	class Animal {
		speak() {
			return 'meow';
		}
	}
	return Animal;
};

class Circle {
	static kind = 'circle';

	static parse(text) {
		return new Circle(Number(text));
	}

	constructor(radius) {
		this.radius = radius;
	}

	area() {
		return 3 * this.radius ** 2;
	}
}

class Square {
	static kind = 'square';

	static parse(text, scale = 1) {
		return new Square(text * scale);
	}

	constructor(side) {
		this.side = side;
	}

	area() {
		return this.side ** 2;
	}
}

const kinds = [Circle, Square];

const read = (line) => {
	const [kind, size] = line.split(':');
	const found = kinds.find((k) => k.kind === kind);
	return found ? found.parse(size) : null;
};

exports.main = function () {
	shop.add('nut', 5);
	console.log(shop.find('nut').take(2).worth, shop.find('nut') instanceof shop.Item);
	try {
		shop.find('nut').take(9);
	} catch (error) {
		console.log(error.name, error.message, error instanceof shop.OutOfStock ? error.wanted : '-');
	}
	console.log(new shop.Item('own', 1).worth, shop.made());

	const first = new widgets.Widget('a');
	const second = new widgets.Widget('b');
	console.log(first.show(), second.show(), widgets.count(), last);

	console.log(new (makeDog())().speak(), new (makeCat())().speak());

	console.log(read('circle:2').area(), read('square:3').area(), read('oval:1'));
	console.log(kinds.map((kind) => kind.name).join(), new Circle(1).constructor.name);
};
