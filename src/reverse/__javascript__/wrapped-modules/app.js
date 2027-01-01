// Files inside one function, as libraries were written for browsers and Node alike.
(function () {
	'use strict';
	var Events = require('./events'),
		util = require('./util');
	exports.main = function () {
		var out = [];
		new Events()
			.on('a', function (x, y) {
				out.push(x + y);
			})
			.emit('a', 1, 2)
			.emit('b');
		console.log(out, util.VERSION);
	};
}).call(this);
