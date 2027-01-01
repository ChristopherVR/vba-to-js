class Base {
	run(xs) {
		return xs.filter((x) => this.accepts(x)).map((x) => this.convert(x, 2));
	}
}
class Evens extends Base {
	accepts(x) {
		return x % 2 === 0;
	}
	convert(x, by) {
		return x * by;
	}
}
class Texts extends Base {
	accepts(x) {
		return true;
	}
	convert(x) {
		return 't' + x;
	}
}
exports.show = function () {
	console.log(new Evens().run([1, 2, 4]), new Texts().run([1, 2]));
};
