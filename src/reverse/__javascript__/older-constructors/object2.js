const counter = {
	inc() {
		this.n = (this.n || 0) + 1;
		return this;
	},
	get twice() {
		return this.n * 2;
	},
};
exports.show = function () {
	console.log(counter.inc().inc().twice, counter.n);
};
