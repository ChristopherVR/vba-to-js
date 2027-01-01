class Node2 {
	constructor(k, v) {
		this.k = k;
		this.v = v;
		this.prev = this.next = null;
	}
}
class LRU {
	constructor(cap) {
		this.cap = cap;
		this.map = new Map();
	}
	get(k) {
		if (!this.map.has(k)) return -1;
		const v = this.map.get(k);
		this.map.delete(k);
		this.map.set(k, v);
		return v;
	}
	put(k, v) {
		this.map.delete(k);
		this.map.set(k, v);
		if (this.map.size > this.cap) this.map.delete(this.map.keys().next().value);
	}
}

exports.show = function () {
	const c = new LRU(2);
	c.put('a', 1);
	c.put('b', 2);
	c.get('a');
	c.put('c', 3);
	console.log(c.get('b'), c.get('a'), [...c.map.keys()]);
};
