var EventBus = {
	topics: {},
	on: function (t, f) {
		(this.topics[t] = this.topics[t] || []).push(f);
	},
	emit: function (t, d) {
		(this.topics[t] || []).forEach(function (f) {
			f(d);
		});
	},
};

exports.show = function () {
	var s = [];
	EventBus.on('x', function (d) {
		s.push(d);
	});
	EventBus.emit('x', 1);
	EventBus.emit('y', 2);
	EventBus.emit('x', 3);
	console.log(s);
};
