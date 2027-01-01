const path = require('path');
const files = ['src/a.js', 'src/lib/b.test.js', 'README.md'];
exports.show = function () {
	console.log(
		files
			.map((f) => path.parse(f))
			.filter((p) => p.ext === '.js')
			.map((p) => p.dir + '|' + p.name),
	);
	const by = {};
	for (const f of files) (by[path.extname(f)] = by[path.extname(f)] || []).push(path.basename(f));
	console.log(by);
};
