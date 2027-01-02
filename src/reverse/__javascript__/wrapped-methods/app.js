'use strict';
// Methods that get another function while the program runs: logging, memoizing, spying, middleware.

const calls = [];

const wrap = (object, name, before) => {
	const old = object[name];
	object[name] = function (...args) {
		before(name, args);
		return old.apply(this, args);
	};
};

const prices = {
	rate: 2,
	gross(net) {
		return net * this.rate;
	},
	sum(a, b) {
		return a + b;
	},
};

const service = {
	loads: 0,
	load(key) {
		this.loads++;
		return key + '!';
	},
};

const memoize = (object, name) => {
	const cache = {};
	const load = object[name].bind(object);
	object[name] = (key) => (key in cache ? cache[key] : (cache[key] = load(key)));
};

class Repository {
	constructor() {
		this.rows = [];
	}

	save(row) {
		this.rows.push(row);
		return this.rows.length;
	}

	all() {
		return this.rows;
	}
}

function spy(object, ...names) {
	const seen = [];
	for (const name of names) {
		const real = object[name];
		object[name] = function (...args) {
			seen.push(name + args.length);
			return real.apply(this, args);
		};
	}
	return seen;
}

const createStore = (reducer, state) => ({
	getState: () => state,
	dispatch(action) {
		state = reducer(state, action);
		return action;
	},
});

const withLog = (store) => {
	const next = store.dispatch;
	const log = [];
	store.dispatch = (action) => {
		log.push(action.type);
		return next(action);
	};
	return log;
};

const output = {
	lines: [],
	write(...parts) {
		this.lines.push(parts.join(' '));
	},
};

exports.main = function () {
	wrap(prices, 'gross', (name, args) => calls.push(name + args.length));
	wrap(prices, 'sum', (name) => calls.push(name));
	console.log(prices.gross(4), prices.sum(1, 2), calls.join());

	memoize(service, 'load');
	console.log(service.load('a'), service.load('a'), service.load('b'), service.loads);

	const repository = new Repository();
	const seen = spy(repository, 'save', 'all');
	repository.save({ id: 1 });
	console.log(repository.save({ id: 2 }), repository.all().length, seen.join());
	// Another object of the class keeps the method it has.
	console.log(new Repository().save({ id: 3 }), seen.length);

	const store = createStore((n, action) => (action.type === 'add' ? n + action.by : n), 1);
	const log = withLog(store);
	store.dispatch({ type: 'add', by: 4 });
	store.dispatch({ type: 'none' });
	console.log(store.getState(), log.join());

	const real = output.write;
	output.write = (...parts) => real.call(output, '>', ...parts);
	output.write('one', 1);
	output.write = real;
	output.write('two');
	console.log(output.lines.join('|'));
};
