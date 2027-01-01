var Logger = require('./logger');
var inventory = require('./inventory');
exports.main = function () {
	var log = new Logger('inv');
	var inv = inventory(log);
	inv.add('bolt', 10);
	inv.add('nut', 5);
	inv.remove('bolt', 3);
	inv.remove('nut', 9);
	log.lines.forEach(function (l) {
		console.log(l);
	});
	console.log(inv.report());
};
