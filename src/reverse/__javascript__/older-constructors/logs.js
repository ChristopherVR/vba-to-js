const { Log: Other, level } = require('./lib/logger');
exports.show = function () {
	console.log(Other.level, level, new Other().add(2).l, Other.make().l);
};
