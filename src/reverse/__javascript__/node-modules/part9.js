const { promisify } = require('util');
const sleep = promisify((ms, cb) => setTimeout(() => cb(null, ms), ms));
const go = async () => {
	console.log(await sleep(1));
	console.log(await sleep(2));
};
exports.show = function () {
	return go();
};
