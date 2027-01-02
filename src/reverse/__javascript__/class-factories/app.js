'use strict';
const Model = require('./lib/model');

const Todo = Model.extend(
	{
		defaults: { done: false, title: 'none' },
		toggle() {
			return this.set('done', !this.get('done'));
		},
		describe() {
			return this.cid + ':' + this.get('title') + (this.get('done') ? '*' : '');
		},
	},
	{ limit: 3 },
);

const Urgent = Todo.extend({
	initialize(attrs, level) {
		this.level = level || 1;
	},
	describe() {
		return Urgent.__super__.describe.call(this) + '!' + this.level;
	},
});

// A function that makes a class of an object, with members that several classes share.
const Observable = {
	on: function (name, handler) {
		this.handlers = this.handlers || {};
		(this.handlers[name] = this.handlers[name] || []).push(handler);
		return this;
	},
	fire: function (name, value) {
		const list = (this.handlers || {})[name] || [];
		list.forEach(function (handler) {
			handler(value);
		});
	},
};

function createClass(mixins, body) {
	var Made = function () {
		if (this.init) this.init.apply(this, arguments);
	};
	mixins.concat([body]).forEach(function (source) {
		for (var key in source) Made.prototype[key] = source[key];
	});
	return Made;
}

const Stock = createClass([Observable], {
	init: function (symbol, price) {
		this.symbol = symbol;
		this.price = price;
	},
	update: function (price) {
		this.price = price;
		this.fire('change', this.symbol + '=' + price);
	},
});

// `this._super()` reaches the method that one of a subclass stands for.
var initializing = false;
var Class = function () {};
Class.extend = function (props) {
	var above = this.prototype;
	initializing = true;
	var prototype = new this();
	initializing = false;
	for (var name in props) {
		prototype[name] =
			typeof props[name] === 'function' && typeof above[name] === 'function'
				? (function (name, fn) {
						return function () {
							var before = this._super;
							this._super = above[name];
							var result = fn.apply(this, arguments);
							this._super = before;
							return result;
						};
					})(name, props[name])
				: props[name];
	}
	function Class() {
		if (!initializing && this.init) this.init.apply(this, arguments);
	}
	Class.prototype = prototype;
	Class.prototype.constructor = Class;
	Class.extend = this.extend;
	return Class;
};

const Animal = Class.extend({
	init: function (name) {
		this.name = name;
	},
	speak: function () {
		return this.name + ' makes a sound';
	},
});

const Dog = Animal.extend({
	init: function (name, trick) {
		this._super(name.toUpperCase());
		this.trick = trick;
	},
	speak: function () {
		return this._super() + ' and can ' + this.trick;
	},
});

// A class that uses what the function around it was given.
function makeStack(limit) {
	class Stack {
		constructor() {
			this.items = [];
		}
		push(item) {
			if (this.items.length >= limit) throw new Error('full at ' + limit);
			this.items.push(item);
			return this;
		}
	}
	return Stack;
}
const Small = makeStack(1);
const Large = makeStack(100);

exports.main = function () {
	const first = new Todo({ title: 'milk' });
	console.log(first.toggle().describe(), first.toggle().describe());
	const second = new Urgent({ title: 'rent' }, 4);
	console.log(second.describe(), new Urgent().describe(), Todo.limit, Urgent.limit);
	console.log(second instanceof Todo, second instanceof Model, first instanceof Urgent);

	const log = [];
	const stock = new Stock('ABC', 1);
	stock.on('change', function (text) {
		log.push(text);
	});
	stock.update(2);
	stock.update(3);
	console.log(log.join(' '), stock.price);

	console.log(new Animal('cat').speak());
	const dog = new Dog('rex', 'roll');
	console.log(dog.speak(), dog instanceof Animal);

	try {
		new Small().push('a').push('b');
	} catch (e) {
		console.log(e.message);
	}
	console.log(new Large().push('a').push('b').items.length);
};
