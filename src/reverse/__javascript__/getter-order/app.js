'use strict';
// A getter that builds a list is read where it stands, before what comes after it changes the list,
// and a list that functions share can begin as null.

class Queue {
	constructor(...items) {
		this.items = items;
	}

	get all() {
		return [...this.items];
	}

	get size() {
		return this.items.length;
	}

	take() {
		return this.items.shift();
	}
}

const recent = (max) => {
	const values = new Map();
	return {
		get(key) {
			if (!values.has(key)) return undefined;
			const value = values.get(key);
			values.delete(key);
			values.set(key, value);
			return value;
		},
		set(key, value) {
			values.delete(key);
			values.set(key, value);
			if (values.size > max) values.delete(values.keys().next().value);
			return this;
		},
		get keys() {
			return [...values.keys()];
		},
	};
};

function markup(text) {
	const out = [];
	let list = null;
	const flush = () => {
		if (list) out.push(`<ul>${list.map((item) => `<li>${item}</li>`).join('')}</ul>`);
		list = null;
	};
	for (const line of text.split('\n')) {
		if (line.startsWith('- ')) {
			(list ||= []).push(line.slice(2));
			continue;
		}
		flush();
		if (line) out.push(`<p>${line}</p>`);
	}
	flush();
	return out;
}

exports.main = function () {
	const queue = new Queue(1, 2, 3);
	console.log(queue.all, queue.size, queue.take(), queue.all);
	console.log(queue.size + '/' + queue.take() + '/' + queue.size);

	const cache = recent(2).set('a', 1).set('b', 2);
	cache.get('a');
	cache.set('c', 3);
	console.log(cache.keys, cache.get('b'), cache.get('a'), cache.keys);

	console.log(markup('intro\n- one\n- two\n\n- three').join('\n'));
};
