'use strict';
// A state machine whose states have methods that say `this` of the machine, and an edit history.
function machine(def) {
	let state = def.initial;
	const ctx = Object.assign({}, def.context);
	const seen = [];
	const enter = (s) => {
		const a = def.states[s].entry;
		if (a) a.call(api, ctx);
	};
	const api = {
		get state() {
			return state;
		},
		get context() {
			return ctx;
		},
		send(e, data) {
			let t = (def.states[state].on || {})[e];
			if (typeof t === 'string') t = { to: t };
			if (Array.isArray(t)) t = t.find((x) => !x.when || x.when(ctx, data));
			if (!t) return false;
			if (def.states[state].exit) def.states[state].exit(ctx);
			if (t.do) t.do(ctx, data);
			seen.push(state + '>' + t.to);
			state = t.to;
			enter(state);
			return true;
		},
		seen,
	};
	enter(state);
	return api;
}

const mixin = {
	hi() {
		return 'hi ' + this.name;
	},
	bye() {
		return 'bye ' + this.name;
	},
};

class Person {
	constructor(name) {
		this.name = name;
	}
}

const rules = {
	min: {
		ok(v) {
			return v >= this.arg;
		},
		text: 'too small',
	},
	max: {
		ok(v) {
			return v <= this.arg;
		},
		text: 'too large',
	},
};
const check = (spec, v) =>
	Object.entries(spec)
		.filter(([k, arg]) => !rules[k].ok.call({ arg }, v))
		.map(([k]) => rules[k].text);

exports.main = function () {
	const m = machine({
		initial: 'idle',
		context: { tries: 0, log: [] },
		states: {
			idle: { on: { START: 'busy' } },
			busy: {
				entry: (c) => {
					c.tries++;
					c.log.push('try ' + c.tries);
				},
				exit: (c) => c.log.push('left'),
				on: { FAIL: [{ to: 'idle', when: (c) => c.tries < 2 }, { to: 'dead' }] },
			},
			dead: {
				entry(c) {
					c.log.push('dead in ' + this.state);
				},
			},
		},
	});
	console.log(m.send('FAIL'), m.send('START'), m.send('FAIL'), m.send('START'), m.send('FAIL'));
	console.log(m.state, m.context, m.seen.join(' '));

	const p = new Person('Ann');
	console.log(mixin.hi.call(p), ['hi', 'bye'].map((k) => mixin[k].call(p)).join());
	console.log(check({ min: 2, max: 5 }, 7), check({ min: 2 }, 1), check({ max: 9 }, 3));
};
