const path = require('path');
exports.show = function () {
	console.log(
		path.relative('C:\\a\\b', 'C:\\a\\c\\d.txt'),
		path.resolve('C:\\x', '..', 'y'),
		path.format({ dir: 'C:\\q', base: 'r.s' }),
		path.resolve('C:\\'),
		path.relative('C:\\a', 'C:\\a') === '',
		path.relative('C:\\a', 'D:\\b'),
		path.format({ name: 'a', ext: '.b' }),
		path.resolve('C:\\a', '/b'),
	);
};
