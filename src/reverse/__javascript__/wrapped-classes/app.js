// Classes that a function makes and gives back, called without new, with a valueOf; an argument parser.
var Money = (function () {
	var fmt = function (n) {
		return (n < 0 ? '-' : '') + '$' + Math.abs(n).toFixed(2);
	};
	function M(c) {
		if (!(this instanceof M)) return new M(c);
		this.c = Math.round(c * 100);
	}
	M.prototype.plus = function (o) {
		return M((this.c + o.c) / 100);
	};
	M.prototype.valueOf = function () {
		return this.c / 100;
	};
	M.prototype.toString = function () {
		return fmt(this.c / 100);
	};
	M.zero = M(0);
	return M;
})();

const tag = 'outer';
const Counter = (() => {
	let made = 0;
	const tag = (n) => `#${n}`;
	return class {
		constructor() {
			this.id = tag(++made);
		}
		static get made() {
			return made;
		}
	};
})();

var Animal = (function () {
	function Animal(name) {
		this.name = name;
	}
	Animal.prototype.hi = function () {
		return 'I am ' + this.name;
	};
	return Animal;
})();
var Dog = (function (_super) {
	function Dog(name) {
		_super.call(this, name);
		this.legs = 4;
	}
	Dog.prototype = Object.create(_super.prototype);
	Dog.prototype.constructor = Dog;
	Dog.prototype.hi = function () {
		return _super.prototype.hi.call(this) + ', a dog';
	};
	return Dog;
})(Animal);

const parseArgs = (args) =>
	args.reduce(
		(o, x) => {
			const m = /^--(no-)?([\w-]+)(?:=(.*))?$/.exec(x);
			if (m) o[m[2]] = m[1] ? false : (m[3] ?? true);
			else if (!/^-/.test(x)) o._.push(x);
			else for (const c of x.slice(1)) o[c] = true;
			return o;
		},
		{ _: [] },
	);

exports.main = function () {
	var total = [1234.5, -3.25, 1e3].map(Money).reduce(function (a, b) {
		return a.plus(b);
	}, Money.zero);
	console.log(String(total), total > 1000, total - 1, '' + Money(-5), total == 2231.25);
	const prices = { a: Money(3), b: 4 };
	console.log(
		['a', 'b'].map((k) => prices[k] * 2),
		Math.max(prices.a, 1),
	);
	new Counter();
	console.log(new Counter().id, Counter.made, tag);
	var d = new Dog('Rex');
	console.log(d.hi(), d.legs, d instanceof Animal, new Animal('Tom').hi());
	console.log(parseArgs(['in.txt', '--dry-run', '--no-color', '--out=b c', '-xv', 'two']));
};
