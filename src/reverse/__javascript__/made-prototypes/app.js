// Prototypes that loops and helpers fill, and classes as the TypeScript compiler writes them.
var __extends =
	(this && this.__extends) ||
	(function () {
		var extendStatics = function (d, b) {
			extendStatics =
				Object.setPrototypeOf ||
				function (d, b) {
					d.__proto__ = b;
				};
			return extendStatics(d, b);
		};
		return function (d, b) {
			extendStatics(d, b);
			function __() {
				this.constructor = d;
			}
			d.prototype = b === null ? Object.create(b) : ((__.prototype = b.prototype), new __());
		};
	})();
var util = {
	inherits: function (C, P) {
		C.super_ = P;
		C.prototype = Object.create(P.prototype, { constructor: { value: C } });
	},
};
const extend = (to, from) => {
	for (const k of Object.keys(from)) to[k] = from[k];
	return to;
};

function Emitter() {
	this.handlers = {};
}
Emitter.prototype.on = function (name, f) {
	(this.handlers[name] || (this.handlers[name] = [])).push(f);
	return this;
};
Emitter.prototype.emit = function (name) {
	var args = Array.prototype.slice.call(arguments, 1),
		self = this;
	(this.handlers[name] || []).forEach(function (f) {
		f.apply(self, args);
	});
	return this;
};
function Job(n) {
	Emitter.call(this);
	this.n = n;
}
util.inherits(Job, Emitter);
Job.prototype.run = function () {
	for (var i = 1; i <= this.n; i++) this.emit('tick', i, this.n);
	return this.emit('done');
};

const levels = { debug: 0, info: 1, warn: 2 };
function Log(min) {
	this.min = min;
	this.out = [];
}
Object.keys(levels).forEach(function (name) {
	Log.prototype[name] = function (m) {
		if (levels[name] >= this.min) this.out.push(name + ' ' + m);
		return this;
	};
});
Object.entries({ quiet: 9, loud: 0 }).forEach(([k, v]) => {
	Log[k] = () => new Log(v);
});
for (const [name, sign] of [
	['up', 1],
	['down', -1],
])
	Log.prototype[name] = function (by) {
		this.min += sign * by;
		return this.min;
	};
extend(Log.prototype, {
	count() {
		return this.out.length;
	},
});

var Animal = /** @class */ (function () {
	function Animal(name) {
		this.name = name;
	}
	Animal.prototype.hi = function () {
		return 'I am ' + this.name;
	};
	return Animal;
})();
var Pet = /** @class */ (function (_super) {
	__extends(Pet, _super);
	function Pet() {
		return (_super !== null && _super.apply(this, arguments)) || this;
	}
	Pet.prototype.call = function () {
		return this.name + '!';
	};
	return Pet;
})(Animal);
var Dog = /** @class */ (function (_super) {
	__extends(Dog, _super);
	function Dog(name, age) {
		var _this = _super.call(this, name + 'dog') || this;
		_this.age = age;
		_this.older = function (by) {
			return _this.age + by;
		};
		return _this;
	}
	Object.defineProperty(Dog.prototype, 'human', {
		get: function () {
			return this.age * 7;
		},
		enumerable: false,
		configurable: true,
	});
	Dog.prototype.hi = function () {
		return _super.prototype.hi.call(this) + ', ' + this.human;
	};
	Dog.of = function (name) {
		return new Dog(name, 1);
	};
	return Dog;
})(Pet);

exports.main = function () {
	var out = [];
	new Job(3)
		.on('tick', function (i, n) {
			out.push(i + '/' + n);
		})
		.on('done', function () {
			out.push('end ' + this.n);
		})
		.run();
	console.log(out.join());
	const log = new Log(1).debug('a').info('b').warn('c');
	console.log(
		log.out,
		log.count(),
		log.up(2),
		log.down(1),
		Log.loud().debug('x').out,
		Log.quiet().warn('y').out,
	);
	const d = Dog.of('hot');
	console.log(d.hi(), d.call(), d.older(3), new Pet('cat').hi(), d instanceof Animal);
};
