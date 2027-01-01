// The name and the length of a function, and statics that make an object of the class they are asked on.
const area = (w, h) => w * h;
function timed(fn, label = fn.name) {
	return (...a) => `${label}/${fn.length}: ${fn(...a)}`;
}
class Base {
	static make(n) {
		const made = new this();
		made.n = n;
		return made;
	}
	hi() {
		return `base ${this.n}`;
	}
}
class Kid extends Base {
	hi() {
		return `kid ${this.n}`;
	}
}
exports.show = function () {
	console.log(area.name, area.length, timed(area)(2, 3), timed(area, 'x')(1, 1));
	console.log(Kid.make(4).hi(), Base.make(5).hi());
};
