class Money {
	#c;
	constructor(v) {
		this.#c = Math.round(v * 100);
	}
	static of(v) {
		return new Money(v);
	}
	plus(o) {
		return new Money((this.#c + o.#c) / 100);
	}
	get value() {
		return this.#c / 100;
	}
	toString() {
		return `$${this.value.toFixed(2)}`;
	}
	toJSON() {
		return this.value;
	}
}

exports.show = function () {
	const m = Money.of(1.1).plus(Money.of(2.2));
	console.log(`${m}`, m.value, JSON.stringify({ m }));
};
