const DEF = { host: 'h', port: 1 };
class Conf {
	constructor(o = {}) {
		Object.keys(DEF).forEach((k) => {
			this[k] = k in o ? o[k] : DEF[k];
		});
	}
	url() {
		return `${this.host}:${this.port}`;
	}
}
exports.show = function () {
	const c = new Conf({ port: 9 });
	console.log(c, c.url(), new Conf().port);
};
