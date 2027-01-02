'use strict';
// The parts of a small test library: checks that are copied into another object, functions that keep
// their calls, and hooks of the groups around a test.
const assert = require('assert');

const expect = (got) => {
	const check = (neg) => {
		const run = (ok, text) => {
			if (ok === neg)
				throw new assert.AssertionError({ message: `expected ${got} ${neg ? 'not ' : ''}${text}` });
		};
		return {
			toBe: (w) => run(got === w, `to be ${w}`),
			above: (w) => run(got > w, `above ${w}`),
		};
	};
	return { ...check(false), not: check(true) };
};

const mock = (impl = () => undefined) => {
	const f = (...args) => {
		f.calls.push(args);
		if (f.once.length) return f.once.shift();
		return impl(...args);
	};
	f.calls = [];
	f.once = [];
	f.returnsOnce = (v) => (f.once.push(v), f);
	return f;
};

const suites = [];
let current = null;
const describe = (name, fn) => {
	const s = { name, tests: [], before: [], parent: current };
	suites.push(s);
	current = s;
	fn();
	current = s.parent;
};
const it = (name, fn) => current.tests.push({ name, fn });
const beforeEach = (fn) => current.before.push(fn);

const log = [];
describe('outer', () => {
	beforeEach(() => log.push('one'));
	it('adds', () => expect(1 + 1).toBe(2));
	describe('inner', () => {
		beforeEach(() => log.push('two'));
		it('fails', () => expect(1).above(3));
		it('is not', () => expect(1).not.toBe(1));
	});
});

const printer = (name) => ({ size: (list) => console.log(name, list.length) });

exports.main = function () {
	for (const s of suites) {
		const hooks = [];
		for (let p = s; p; p = p.parent) hooks.unshift(...p.before);
		for (const t of s.tests) {
			hooks.forEach((h) => h());
			try {
				t.fn();
				console.log('ok', s.name, t.name);
			} catch (e) {
				console.log(e.name, s.name, t.name, e.message, e.code);
			}
		}
	}
	console.log(log.join());
	const f = mock((a, b) => a + b).returnsOnce('first');
	console.log(f(1, 2), f(3, 4), f.calls);
	printer('calls').size(f.calls);
};
