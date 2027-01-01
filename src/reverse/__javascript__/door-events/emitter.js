function EventEmitter() {
	this._events = {};
}
EventEmitter.prototype.on = function (type, fn) {
	if (!this._events[type]) this._events[type] = [];
	this._events[type].push({ fn: fn, once: false });
	return this;
};
EventEmitter.prototype.once = function (type, fn) {
	if (!this._events[type]) this._events[type] = [];
	this._events[type].push({ fn: fn, once: true });
	return this;
};
EventEmitter.prototype.emit = function (type) {
	var list = this._events[type];
	if (!list) return false;
	var args = Array.prototype.slice.call(arguments, 1);
	var self = this;
	list.slice().forEach(function (l) {
		l.fn.apply(self, args);
	});
	this._events[type] = list.filter(function (l) {
		return !l.once;
	});
	return true;
};
EventEmitter.prototype.listenerCount = function (type) {
	return (this._events[type] || []).length;
};
module.exports = EventEmitter;
