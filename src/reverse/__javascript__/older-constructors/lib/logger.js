class Log {
	constructor() {
		this.l = [];
	}
	add(x) {
		this.l.push(x);
		return this;
	}
}
exports = module.exports = Log;
exports.Log = Log;
exports.level = 2;
module.exports.default = Log;
module.exports.make = function () {
	return new Log();
};
