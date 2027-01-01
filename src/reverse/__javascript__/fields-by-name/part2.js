const LEVELS = ['debug', 'info'];
class Logger {
	constructor({ level = 'info', sink = console.log } = {}) {
		this.level = level;
		this.sink = sink;
		LEVELS.forEach((l) => {
			this[l] = (...a) => this.write(l, a);
		});
	}
	write(l, a) {
		if (LEVELS.indexOf(l) >= LEVELS.indexOf(this.level)) this.sink(`[${l}]`, ...a);
	}
}
exports.show = function () {
	const l = new Logger();
	l.info('hi', 1);
	l.debug('no');
	const out = [];
	new Logger({ level: 'debug', sink: (...a) => out.push(a.length) }).debug('a', 'b');
	console.log(out);
};
