function EventEmitter() {
	this._events = {};
}
EventEmitter.prototype.on = function (name, fn) {
	(this._events[name] = this._events[name] || []).push(fn);
	return this;
};
EventEmitter.prototype.once = function (name, fn) {
	var self = this;
	function wrap() {
		self.off(name, wrap);
		fn.apply(self, arguments);
	}
	return this.on(name, wrap);
};
EventEmitter.prototype.off = function (name, fn) {
	this._events[name] = (this._events[name] || []).filter(function (f) {
		return f !== fn;
	});
};
EventEmitter.prototype.emit = function (name) {
	var args = Array.prototype.slice.call(arguments, 1),
		list = this._events[name];
	if (!list) return false;
	for (var i = 0; i < list.length; i++) list[i].apply(this, args);
	return true;
};
module.exports = EventEmitter;
