let id = 0;
const events = [];
const bus = {
	on(t, f) {
		(this.h = this.h || {})[t] = [...(this.h[t] || []), f];
		return () => {
			this.h[t] = this.h[t].filter((g) => g !== f);
		};
	},
	emit(t, ...a) {
		(this.h?.[t] || []).forEach((f) => f(...a));
	},
};
exports.show = function () {
	const off = bus.on('x', (v) => events.push(v + ++id));
	bus.emit('x', 'a');
	off();
	bus.emit('x', 'b');
	bus.emit('y');
	console.log(events);
};
