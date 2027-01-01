exports.VERSION = '1.2';
exports.money = function (n) {
	return '$' + exports.fixed(n);
};
exports.fixed = (n) => n.toFixed(2);
