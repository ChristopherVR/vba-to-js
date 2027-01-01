var EventBus = (function () {
	function EventBus() {
		this.handlers = {};
	}
	EventBus.prototype.on = function (name, fn) {
		(this.handlers[name] = this.handlers[name] || []).push(fn);
		return this;
	};
	EventBus.prototype.emit = function (name) {
		var args = Array.prototype.slice.call(arguments, 1);
		(this.handlers[name] || []).forEach(function (h) {
			h.apply(null, args);
		});
	};
	return EventBus;
})();
function Counter(start) {
	var self = this;
	self.value = start || 0;
	self.step = function (n) {
		self.value += n === undefined ? 1 : n;
		return self;
	};
}
Counter.from = function (c) {
	return new Counter(c.value);
};
exports.main = function () {
	var bus = new EventBus(),
		seen = [];
	bus
		.on('a', function (x, y) {
			seen.push(x + y);
		})
		.on('a', function (x) {
			seen.push('only ' + x);
		});
	bus.emit('a', 1, 2);
	bus.emit('b');
	console.log(seen.join());
	var c = new Counter(5);
	c.step().step(4);
	console.log(c.value, Counter.from(c).step().value, new Counter().value);
};
