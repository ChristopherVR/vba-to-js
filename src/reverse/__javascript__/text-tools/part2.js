class Money {
	constructor(c, cur = 'EUR') {
		this.c = c;
		this.cur = cur;
		Object.freeze(this);
	}
	static parse(s) {
		const m = /^(-?\d+)(?:\.(\d\d))?\s*([A-Z]{3})$/.exec(s);
		if (!m) throw new TypeError(`bad money: ${s}`);
		return new Money(Number(m[1]) * 100 + Number(m[2] || 0), m[3]);
	}
	plus(o) {
		if (o.cur !== this.cur) throw new Error('currency');
		return new Money(this.c + o.c, this.cur);
	}
	toString() {
		return `${(this.c / 100).toFixed(2)} ${this.cur}`;
	}
	toJSON() {
		return { amount: this.c / 100, cur: this.cur };
	}
}
exports.show = function () {
	const a = Money.parse('12.50 EUR');
	console.log(`${a.plus(Money.parse('1 EUR'))}`, JSON.stringify([a]), JSON.stringify({ a }));
	try {
		Money.parse('x');
	} catch (e) {
		console.log(e.name, e.message);
	}
};
