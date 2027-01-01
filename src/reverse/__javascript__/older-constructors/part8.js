class P {
	constructor(x) {
		this.x = x;
	}
}
P.ZERO = new P(0);
P.prototype.twice = function () {
	return this.x * 2;
};
P.from = (x) => new P(x);
exports.show = function () {
	console.log(P.ZERO.x, P.from(4).twice());
};
