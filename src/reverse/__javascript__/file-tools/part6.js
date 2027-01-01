const { readFile, writeFile, rm } = require('fs/promises');
const f = require('path').join(require('os').tmpdir(), 'vbatojs_od.txt');
exports.show = function () {
	return writeFile(f, 'x\ny')
		.then(() => readFile(f, { encoding: 'utf8' }))
		.then((t) => console.log(t.split('\n')))
		.then(() => rm(f))
		.then(() => readFile(f, 'utf8'))
		.catch((e) => console.log(e.code, e instanceof Error, e.syscall))
		.finally(() => console.log('end'));
};
