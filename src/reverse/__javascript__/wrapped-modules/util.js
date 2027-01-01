(function (lib) {
	var slice = Array.prototype.slice;
	lib.rest = function (xs, n) {
		return slice.call(xs, n);
	};
	lib.VERSION = '2';
})(typeof exports === 'undefined' ? (this.util = {}) : exports);
