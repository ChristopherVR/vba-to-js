function Q(o) {
	if (!new.target) return new Q(o);
	this.size = o;
}
Q.prototype.get = function () {
	return this.size;
};
exports.show = function () {
	console.log(Q(3).get());
};
