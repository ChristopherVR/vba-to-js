function LinkedList() {
	this.head = null;
	this.size = 0;
}
LinkedList.prototype = {
	add(v) {
		const n = { v, next: null };
		if (!this.head) this.head = n;
		else {
			let c = this.head;
			while (c.next) c = c.next;
			c.next = n;
		}
		this.size++;
		return this;
	},
	reverse() {
		let p = null,
			c = this.head;
		while (c) {
			const x = c.next;
			c.next = p;
			p = c;
			c = x;
		}
		this.head = p;
		return this;
	},
	each(f) {
		for (let c = this.head, i = 0; c; c = c.next, i++) f(c.v, i);
	},
};
exports.show = function () {
	const l = new LinkedList().add(1).add(2).add(3).reverse();
	const o = [];
	l.each((v, i) => o.push(i + ':' + v));
	console.log(o.join(' '), l.size);
};
