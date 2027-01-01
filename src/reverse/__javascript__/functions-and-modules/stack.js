class Stack {
	#items = [];
	static of(...x) {
		const s = new this();
		x.forEach((v) => s.push(v));
		return s;
	}
	push(v) {
		this.#items.push(v);
		return this;
	}
	pop() {
		return this.#items.pop();
	}
	get size() {
		return this.#items.length;
	}
	*[Symbol.iterator]() {
		for (let i = this.#items.length - 1; i >= 0; i--) yield this.#items[i];
	}
	toJSON() {
		return [...this];
	}
}
class MaxStack extends Stack {
	max() {
		return Math.max(...this);
	}
}
exports.show = function () {
	const m = MaxStack.of(3, 9, 4);
	console.log(m.max(), m.pop(), m.size, [...m], JSON.stringify({ m }), m instanceof MaxStack);
};
