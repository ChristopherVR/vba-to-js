'use strict';
// Events that change copies of a state, by functions in a table: the copies are made through JSON.
const clone = (o) => JSON.parse(JSON.stringify(o));

class Store {
	constructor() {
		this.events = [];
		this.projections = new Map();
	}
	project(name, init, on) {
		this.projections.set(name, { state: clone(init), init, on });
		return this;
	}
	append(type, data) {
		const e = { id: this.events.length + 1, type, data };
		this.events.push(e);
		for (const p of this.projections.values()) this.apply(p, e);
	}
	apply(p, e) {
		const f = p.on[e.type];
		if (!f) return;
		const next = f(p.state, e.data, e);
		if (next !== undefined) p.state = next;
	}
	at(name, last) {
		const { init, on } = this.projections.get(name);
		const p = { state: clone(init), on };
		for (const e of this.events) if (e.id <= last) this.apply(p, e);
		return p.state;
	}
}

class Basket {
	constructor() {
		this.items = ['x'];
		this.secret = 1;
	}
	toJSON() {
		return { items: this.items };
	}
}

const edits = {
	add: (s, v) => {
		s.items.push(v);
	},
	drop: (s) => {
		s.items.length--;
	},
	cut: (s, n) => {
		s.items.length -= n;
	},
	clear: (s) => {
		s.items.length = 0;
	},
};

exports.main = function () {
	const store = new Store()
		.project(
			'stock',
			{},
			{
				added: (st, { sku, n }) => {
					st[sku] = (st[sku] || 0) + n;
				},
				gone: (st, { sku }) => {
					delete st[sku];
				},
			},
		)
		.project('log', [], {
			added: (l, d, e) => {
				l.push(`${e.id}+${d.sku}`);
			},
			gone: (l, d) => l.concat(`-${d.sku}`),
		})
		.project('total', 0, { added: (t, { n }) => t + n });
	store.append('added', { sku: 'pen', n: 10 });
	store.append('added', { sku: 'cup', n: 2 });
	store.append('gone', { sku: 'cup' });
	store.append('added', { sku: 'pen', n: 1 });
	for (const name of ['stock', 'log', 'total'])
		console.log(name, store.projections.get(name).state, store.at(name, 2));

	const state = { items: [] };
	const history = [];
	for (const [edit, v] of [
		['add', 1],
		['add', 2],
		['drop'],
		['add', 3],
		['add', 4],
		['cut', 2],
		['clear'],
	]) {
		edits[edit](state, v);
		history.push(clone(state).items.join('+'));
	}
	console.log(history, state);

	const basket = new Basket();
	const copy = clone(basket);
	edits['add'](copy, 'y');
	console.log(basket.items, copy, clone([undefined, 1.5, 'a', null]));
	const other = structuredClone([1, [2]]);
	edits.add({ items: other }, 3);
	console.log(other);
};
