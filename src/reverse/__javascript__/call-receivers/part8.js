function area() {
	return this.w * this.h;
}
function R(w, h) {
	this.w = w;
	this.h = h;
	this.area = area;
}
exports.show = function () {
	console.log(new R(2, 3).area());
};
