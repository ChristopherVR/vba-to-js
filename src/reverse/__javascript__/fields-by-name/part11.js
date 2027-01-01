function Widget(opts) {
	for (var k in opts) this[k] = opts[k];
}
Widget.prototype.show = function () {
	return this.title + '/' + this.size;
};
exports.show = function () {
	const w = new Widget({ title: 't', size: 4 });
	console.log(w.show(), w.title, w.color);
};
