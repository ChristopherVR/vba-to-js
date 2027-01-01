function once(fn) {
	var done = false,
		r;
	return function () {
		if (!done) {
			done = true;
			r = fn.apply(this, arguments);
		}
		return r;
	};
}
function W(n) {
	this.n = n;
}
W.prototype.start = once(function (k) {
	return this.n + k;
});
exports.show = function () {
	var w = new W(3);
	console.log(w.start(1), w.start(5));
};
