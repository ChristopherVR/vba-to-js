module.exports = {
	join() {
		return Array.from(arguments)
			.map((p) => p.replace(/^\/+|\/+$/g, ''))
			.join('/');
	},
	ext: function (name) {
		var i = name.lastIndexOf('.');
		return i < 0 ? '' : name.slice(i);
	},
};
