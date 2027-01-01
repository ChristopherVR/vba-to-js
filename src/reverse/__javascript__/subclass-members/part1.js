function Animal(name) {
	this.name = name;
}
Animal.prototype.speak = function () {
	return this.name + ' ' + this.sound();
};
function Dog(name) {
	Animal.call(this, name);
}
Dog.prototype = Object.create(Animal.prototype);
Dog.prototype.constructor = Dog;
Dog.prototype.sound = function () {
	return 'woof';
};
exports.show = function () {
	var d = new Dog('Rex');
	console.log(d.speak(), d instanceof Animal, d.constructor === Dog);
};
