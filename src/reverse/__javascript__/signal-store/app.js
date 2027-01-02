'use strict';
// Reactive state in the style of signals: computed values, effects, batching, a store with computed getters.
let active = null;
const queue = new Set();
let depth = 0;
function signal(value) {
	const subs = new Set();
	const read = () => {
		if (active) {
			subs.add(active);
			active.deps.add(subs);
		}
		return value;
	};
	read.set = (v) => {
		const next = typeof v === 'function' ? v(value) : v;
		if (Object.is(next, value)) return;
		value = next;
		for (const s of [...subs]) s.mark();
		flush();
	};
	read.peek = () => value;
	return read;
}
function flush() {
	if (depth) return;
	depth++;
	try {
		while (queue.size) {
			const [first] = queue;
			queue.delete(first);
			first.run();
		}
	} finally {
		depth--;
	}
}
const batch = (fn) => {
	depth++;
	try {
		return fn();
	} finally {
		depth--;
		flush();
	}
};
class Node {
	constructor(fn) {
		this.fn = fn;
		this.deps = new Set();
	}
	track() {
		for (const d of this.deps) d.delete(this);
		this.deps.clear();
		const before = active;
		active = this;
		try {
			return this.fn();
		} finally {
			active = before;
		}
	}
	stop() {
		for (const d of this.deps) d.delete(this);
		this.deps.clear();
		queue.delete(this);
	}
}
class Effect extends Node {
	mark() {
		queue.add(this);
	}
	run() {
		if (typeof this.cleanup === 'function') this.cleanup();
		this.cleanup = this.track();
	}
}
class Computed extends Node {
	constructor(fn) {
		super(fn);
		this.dirty = true;
		this.subs = new Set();
		this.runs = 0;
	}
	mark() {
		if (this.dirty) return;
		this.dirty = true;
		for (const s of [...this.subs]) s.mark();
	}
	get value() {
		if (active) {
			this.subs.add(active);
			active.deps.add(this.subs);
		}
		if (this.dirty) {
			this.cached = this.track();
			this.dirty = false;
			this.runs++;
		}
		return this.cached;
	}
}
const effect = (fn) => {
	const e = new Effect(fn);
	e.run();
	return () => e.stop();
};
const computed = (fn) => {
	const c = new Computed(fn);
	return Object.assign(() => c.value, { runs: () => c.runs });
};
function createStore(init) {
	const cells = {},
		api = {};
	for (const [k, v] of Object.entries(init)) {
		if (typeof v === 'function') {
			const c = computed(() => v(api));
			Object.defineProperty(api, k, { get: c, enumerable: true });
		} else {
			cells[k] = signal(v);
			Object.defineProperty(api, k, {
				get: () => cells[k](),
				set: (x) => cells[k].set(x),
				enumerable: true,
			});
		}
	}
	return api;
}
exports.main = function () {
	const log = [],
		a = signal(1),
		b = signal(2),
		sum = computed(() => a() + b()),
		big = computed(() => (sum() > 5 ? 'big' : 'small'));
	const stop = effect(() => {
		log.push(`sum ${sum()} ${big()}`);
		return () => log.push('clean');
	});
	a.set(2);
	batch(() => {
		a.set(5);
		b.set((v) => v * 10);
	});
	b.set(20);
	stop();
	a.set(100);
	console.log(log);
	console.log(sum(), sum.runs(), big.runs(), a.peek());
	const cart = createStore({
		items: [],
		rate: 0.2,
		net: (s) => s.items.reduce((t, i) => t + i.price * i.n, 0),
		total: (s) => +(s.net * (1 + s.rate)).toFixed(2),
	});
	const seen = [];
	effect(() => {
		seen.push(cart.total);
	});
	cart.items = [...cart.items, { price: 9.99, n: 3 }];
	cart.rate = 0.25;
	cart.items = cart.items.map((i) => ({ ...i, n: i.n + 1 }));
	console.log(seen, cart.net, Object.keys(cart));
};
