const { promisify } = require('util');
const sleep = promisify((ms, cb) => setTimeout(() => cb(null, ms), ms));
exports.show = function () {
	return sleep(2).then((x) => console.log(x));
};
