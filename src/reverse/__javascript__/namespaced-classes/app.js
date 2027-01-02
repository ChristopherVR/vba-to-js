'use strict';
// Classes kept in objects, as programs had them before modules: `App.models.User = function ...`.

var App = App || {};
App.models = {};
App.count = 0;

App.models.User = function (name) {
	this.name = name;
	App.count++;
};
App.models.User.prototype.greet = function () {
	return 'hi ' + this.name;
};
App.models.User.guest = function () {
	return new App.models.User('guest');
};

App.models.Admin = function (name) {
	App.models.User.call(this, name);
	this.admin = true;
};
App.models.Admin.prototype = Object.create(App.models.User.prototype);
App.models.Admin.prototype.constructor = App.models.Admin;
App.models.Admin.prototype.greet = function () {
	return App.models.User.prototype.greet.call(this) + '*';
};

// A function that makes objects of a class it holds itself.
var query = function (text) {
	return new query.List(text);
};
query.List = function (text) {
	this.items = text.split(' ');
};
query.List.prototype = {
	each: function (visit) {
		for (var i = 0; i < this.items.length; i++)
			if (visit.call(this.items[i], i, this.items[i]) === false) break;
		return this;
	},
	add: function (item) {
		this.items.push(item);
		return this;
	},
};

// Written inside the object, and found by a name while the program runs.
var shapes = {
	Square: function (side) {
		this.side = side;
	},
	Circle: function (radius) {
		this.radius = radius;
	},
	make: function (kind, size) {
		return new shapes[kind](size);
	},
};
shapes.Square.prototype.area = function () {
	return this.side * this.side;
};
shapes.Circle.prototype.area = function () {
	return 3 * this.radius * this.radius;
};

const tools = {};
tools.Tool = class {
	describe() {
		return `${this.name} for ${this.use}`;
	}
};
tools.Saw = class extends tools.Tool {
	constructor() {
		super();
		this.name = 'saw';
		this.use = 'wood';
	}
};

exports.main = function () {
	const admin = new App.models.Admin('ann');
	console.log(admin.greet(), new App.models.User('bo').greet(), App.models.User.guest().greet());
	console.log(admin instanceof App.models.User, App.count, admin.admin);

	const seen = [];
	query('a b c')
		.add('d')
		.each((i, item) => {
			if (i === 3) return false;
			seen.push(i + item);
		});
	console.log(seen.join(), query('x') instanceof query.List);

	console.log(shapes.make('Square', 3).area(), shapes.make('Circle', 2).area());
	console.log(new shapes.Square(1), Object.keys(shapes).join());

	console.log(new tools.Saw().describe(), new tools.Tool().describe());
	console.log(new tools.Tool(), Object.keys(new tools.Saw()).join());
};
