function Animal(name) {
	this.name = name;
}
Animal.prototype.speak = function () {
	return this.name + ' makes a noise';
};
function Dog(name) {
	Animal.call(this, name);
	this.tricks = [];
}
Dog.prototype = Object.create(Animal.prototype);
Dog.prototype.constructor = Dog;
Dog.prototype.add = function (t) {
	this.tricks.push(t);
	return this;
};
Dog.prototype.speak = function () {
	return Animal.prototype.speak.call(this) + ': woof';
};
exports.show = function () {
	var d = new Dog('Rex');
	console.log(d.add('sit').add('roll').tricks, d.speak(), d instanceof Animal, d.constructor.name);
	var ds = ['a', 'b'].map(function (n) {
		return new Dog(n);
	});
	ds[0].add('x');
	console.log(
		ds.map(function (x) {
			return x.tricks.length;
		}),
	);
};
