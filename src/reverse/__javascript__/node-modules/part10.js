const { EOL } = require('os');
const { NOPE_Y = 'dflt', NOPE_Z } = process.env;
exports.show = function () {
	console.log(JSON.stringify(EOL), NOPE_Y, NOPE_Z, require('os').platform());
};
