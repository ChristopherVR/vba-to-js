function Animal(n) {
	this.n = n;
}
Animal.prototype.say = function () {
	return this.n + ' ' + this.sound();
};
function Dog(n) {
	Animal.call(this, n);
}
Dog.prototype = Object.create(Animal.prototype);
Dog.prototype.constructor = Dog;
Dog.prototype.sound = () => 'woof';
exports.show = function () {
	const d = new Dog('rex');
	console.log(d.say(), d instanceof Animal, d.constructor.name);
	try {
		new Animal('x').say();
	} catch (e) {
		console.log(e instanceof TypeError, e.name);
	}
};
