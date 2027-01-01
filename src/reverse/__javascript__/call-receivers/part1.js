var app = {
	name: 'app',
	handlers: {},
	on: function (n, f) {
		this.handlers[n] = f;
		return this;
	},
	fire: function (n) {
		var a = [].slice.call(arguments, 1);
		return this.handlers[n].apply(this, a);
	},
};
exports.show = function () {
	app
		.on('go', function (x, y) {
			return this.name + x + y;
		})
		.on('no', function () {
			return arguments.length;
		});
	console.log(app.fire('go', 1, 2), app.fire('no', 1, 2, 3));
};
