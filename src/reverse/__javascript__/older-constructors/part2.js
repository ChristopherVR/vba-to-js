function Q(o) {
	var self = this;
	if (!(self instanceof Q)) return new Q(o);
	self.size = o;
}
Q.prototype.get = function () {
	return this.size;
};
exports.show = function () {
	console.log(Q(3).get());
};
