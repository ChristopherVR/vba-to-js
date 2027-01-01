class T {
	constructor() {
		this.at = new Date(2020, 0, 31);
	}
	next() {
		this.at.setDate(this.at.getDate() + 1);
		return this;
	}
}
exports.show = function () {
	const t = new T().next();
	console.log(t.at.getMonth(), t.next().at.getDate());
};
