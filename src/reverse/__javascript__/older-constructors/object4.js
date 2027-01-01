const a = {
	init() {
		this.list = [];
		this.on = false;
		return this;
	},
	add(x) {
		this.list.push(x);
		this.on = true;
	},
};
exports.show = function () {
	a.init();
	a.add(3);
	a.add(4);
	console.log(a.list, a.on, a.list.length);
};
