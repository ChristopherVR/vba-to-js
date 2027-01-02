'use strict';
// Objects that get members after they are made, and some that they never get.

const counter = {
	count: 0,
	step() {
		this.count += this.by || 1;
		this.last = 'step';
		return this;
	},
};
counter.reset = function () {
	this.count = 0;
	return this;
};

const api = {};
Object.assign(api, {
	base: 'v1',
	path(name) {
		return this.base + '/' + name;
	},
});
Object.assign(api, { retries: 2 });
api.timeout = 30;

function makeTimer(seconds) {
	const timer = {
		seconds,
		text() {
			return this.seconds + 's';
		},
	};
	timer.twice = seconds * 2;
	timer.total = function () {
		return this.seconds + this.twice;
	};
	return timer;
}

const base = {
	rate: 2,
	cost(hours) {
		return hours * this.rate;
	},
	label() {
		return 'plain';
	},
};
// What the calls give says what `options` can have.
const plan = (options) => ({ ...base, ...options });

exports.main = function () {
	console.log(Object.keys(counter).join());
	console.log(counter.step().count, counter.last, counter.missing);
	counter.by = 5;
	console.log(counter.step().step().count, Object.keys(counter).join());
	console.log(counter.reset().count, typeof counter.missing, counter.missing?.size);

	console.log(api.path('users'), api.retries, api.timeout, api.none ?? 'no limit');
	console.log(api);

	const timer = makeTimer(3);
	console.log(timer.text(), timer.twice, timer.total());
	console.log(timer);

	const fast = plan({ rate: 5, tag: 'fast' });
	const named = plan({ rate: 1, tag: 'slow', label: () => 'mine' });
	console.log(fast.cost(2), fast.tag, fast.label(), named.cost(2), named.label());

	// Reading a key that is not there does not add it.
	const sizes = { small: 1 };
	console.log(sizes.large, sizes.huge?.width, sizes.tiny === undefined, sizes.odd ?? 'none');
	console.log(Object.keys(sizes).join(), JSON.stringify(sizes));
};
