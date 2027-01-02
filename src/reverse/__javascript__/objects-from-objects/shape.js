'use strict';
const shape = {
	name: 'shape',
	named(name) {
		const made = Object.create(this);
		made.name = name;
		return made;
	},
	area() {
		return 0;
	},
	describe() {
		return this.name + ' ' + this.area();
	},
};
module.exports = shape;
