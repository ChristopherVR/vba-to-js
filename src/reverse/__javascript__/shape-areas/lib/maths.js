const area = (a, b) => a * b;
module.exports.area = area;
module.exports.PI2 = Math.PI * 2;
module.exports.helpers = {
	round(x, d) {
		const f = Math.pow(10, d);
		return Math.round(x * f) / f;
	},
};
