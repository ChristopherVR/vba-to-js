var Animal = {
	init: function (n) {
		this.name = n;
		return this;
	},
	speak: function () {
		return this.name + ' makes a noise';
	},
};
var Dog = Object.create(Animal);
Dog.speak = function () {
	return Animal.speak.call(this) + ': woof';
};

exports.show = function () {
	var d = Object.create(Dog).init('Rex');
	var a = Object.create(Animal).init('Cat');
	console.log(d.speak(), a.speak(), Animal.isPrototypeOf(d), d.name);
};
