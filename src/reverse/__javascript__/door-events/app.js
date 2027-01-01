var util = require('util');
var EventEmitter = require('./emitter');
function Door(name) {
	EventEmitter.call(this);
	this.name = name;
	this.open = false;
}
util.inherits(Door, EventEmitter);
Door.prototype.toggle = function () {
	this.open = !this.open;
	this.emit(this.open ? 'open' : 'close', this.name);
	return this;
};
Door.prototype.log = function () {
	var parts = [];
	for (var i = 0; i < arguments.length; i++) parts.push(arguments[i]);
	return parts.join('/');
};
exports.main = function () {
	var d = new Door('front'),
		seen = [];
	d.on('open', function (n) {
		seen.push('opened ' + n);
	});
	d.once('close', function (n) {
		seen.push('closed ' + n);
	});
	d.toggle().toggle().toggle().toggle();
	console.log(seen);
	console.log(d.log('a', 1, true), d.listenerCount('open'), d.listenerCount('close'));
};
