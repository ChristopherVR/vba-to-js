(function (root, factory) {
	'use strict';
	if (typeof define === 'function' && define.amd) define(['./util'], factory);
	else if (typeof exports === 'object') module.exports = factory(require('./util'));
	else root.Events = factory(root.util);
})(this, function (util) {
	'use strict';
	function Events() {
		this.h = {};
	}
	Events.prototype.on = function (t, f) {
		(this.h[t] = this.h[t] || []).push(f);
		return this;
	};
	Events.prototype.emit = function (t) {
		var a = util.rest(arguments, 1);
		(this.h[t] || []).forEach(function (f) {
			f.apply(null, a);
		});
		return this;
	};
	return Events;
});
