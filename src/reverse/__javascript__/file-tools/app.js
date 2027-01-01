// Node's fs, with text that is not ASCII, folders, errors by their code and promises.
const part1 = require('./part1');
const part2 = require('./part2');
const part3 = require('./part3');
const part4 = require('./part4');
const part5 = require('./part5');
const part6 = require('./part6');

exports.main = async function () {
	await part1.show();
	await part2.show();
	await part3.show();
	await part4.show();
	await part5.show();
	await part6.show();
};
