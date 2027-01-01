function Logger(name) {
	this.name = name;
	this.lines = [];
}
Logger.prototype.write = function (level, msg) {
	this.lines.push('[' + this.name + ':' + level + '] ' + msg);
};
Logger.prototype.info = function (m) {
	this.write('info', m);
};
Logger.prototype.warn = function (m) {
	this.write('warn', m);
};
module.exports = Logger;
