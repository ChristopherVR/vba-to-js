const path = require('path');
exports.show = function () {
	console.log(
		path.normalize('//srv/share/x/../y/'),
		path.dirname('C:\\a'),
		path.parse('/x/y.tar.gz'),
		path.normalize('C:..\\x'),
		path.join(''),
		path.dirname('a/b/'),
		path.basename('C:x.txt'),
		path.extname('.env'),
		path.dirname('//srv/share/x'),
		path.join('a', '..', 'b', './c.txt'),
		path.sep,
		path.isAbsolute('C:\\x'),
		path.isAbsolute('x'),
		path.dirname('/a'),
		path.normalize('a/../..'),
		path.normalize('/..'),
	);
};
