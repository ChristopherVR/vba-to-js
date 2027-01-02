'use strict';
// Classes that extend Array, Map and Set, which VBA classes hold in a field.

class Stack extends Array {
	constructor(limit) {
		super();
		this.limit = limit;
	}

	push(item) {
		if (this.length >= this.limit) this.shift();
		return super.push(item);
	}

	peek() {
		return this[this.length - 1];
	}
}

class Row extends Array {
	sum() {
		return this.reduce((a, b) => a + b, 0);
	}
}

class Tally extends Map {
	count(key) {
		return this.set(key, (this.get(key) || 0) + 1);
	}

	most() {
		return [...this.entries()].sort((a, b) => b[1] - a[1])[0];
	}
}

class Tags extends Set {
	union(other) {
		const all = new Tags(this);
		for (const tag of other) all.add(tag);
		return all;
	}
}

exports.main = function () {
	const stack = new Stack(3);
	for (const n of [1, 2, 3, 4]) stack.push(n);
	console.log(stack.peek(), stack.length, stack.join(), stack.indexOf(3));
	stack.forEach((n, i) => console.log(i, n * 2));

	const row = new Row();
	row.push(4, 5);
	console.log(row.sum(), row[0], row.includes(5), row.pop(), row.sum());

	const tally = new Tally();
	tally.set('x', 1).count('y').count('y').count('z');
	console.log(tally.most().join(), tally.size, tally.has('q'), [...tally.keys()].join());

	const tags = new Tags(['a', 'b']);
	console.log([...tags.union(new Set(['b', 'c']))].join(), tags.size);
};
