class Basket {
	constructor() {
		this.lines = [];
	}
	add(q, p) {
		this.lines.push({ q, p });
	}
}
const total = (b) => b.lines.reduce((s, l) => s + l.q * l.p, 0);
module.exports = { Basket, total };
