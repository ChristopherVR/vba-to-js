'use strict';
// Constructors that give another object, a chain over helpers, and methods found by name.
function Version(s) {
	if (s instanceof Version) return s;
	if (!(this instanceof Version)) return new Version(s);
	const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(s).trim());
	if (!m) throw new TypeError('Invalid version: ' + s);
	[this.major, this.minor, this.patch] = m.slice(1).map(Number);
}
Version.prototype.toString = function () {
	return [this.major, this.minor, this.patch].join('.');
};
Version.prototype.compare = function (o) {
	o = Version(o);
	return this.major - o.major || this.minor - o.minor || this.patch - o.patch;
};

const _ = {};
_.map = (xs, f) => xs.map((x) => f(x));
_.take = (xs, n = 1) => xs.slice(0, n);
_.sum = (xs) => xs.reduce((a, b) => a + b, 0);
function Chain(v) {
	this.v = v;
}
for (const [name, f] of Object.entries(_))
	Chain.prototype[name] = function (...a) {
		return new Chain(f(this.v, ...a));
	};
Chain.prototype.value = function () {
	return this.v;
};

const lookup = (stack, name) => {
	for (const o of stack) if (typeof o === 'object' && name in o) return o[name];
	return undefined;
};
function show(stack, name) {
	let v = lookup(stack, name);
	if (typeof v === 'function') v = v.call(stack[0]);
	return Array.isArray(v) ? v.join('+') : String(v);
}

function options(defs, given) {
	const out = {};
	for (const d of defs) out[d.key] = Array.isArray(d.fallback) ? [...d.fallback] : d.fallback;
	for (const [key, value] of given)
		if (defs.find((d) => d.key === key).many) out[key].push(value);
		else out[key] = value;
	return out;
}

exports.main = function () {
	const v = Version('v1.10.0');
	console.log(Version(v) === v, new Version(v) === v, Version('1.10.0') === v, `${v}`);
	console.log(['1.10.0', '1.2.3', '1.2.10'].sort((a, b) => Version(a).compare(b)).join(' < '));
	try {
		Version('1.2');
	} catch (e) {
		console.log(e.name + ': ' + e.message);
	}
	const chain = new Chain([1, 2, 3, 4]);
	console.log(
		chain
			.map((x) => x * x)
			.take(3)
			.value(),
		chain.take().value(),
		chain.sum().value(),
	);
	const data = {
		people: ['Ann', 'Bo'],
		count() {
			return this.people.length;
		},
	};
	console.log(show([data], 'count'), show([data], 'people'), show([data], 'none'));
	const defs = [
		{ key: 'tags', many: true, fallback: [] },
		{ key: 'level', many: false, fallback: 1 },
	];
	console.log(
		options(defs, [
			['tags', 'a'],
			['tags', 'b'],
		]),
		options(defs, [['level', 5]]),
		defs,
	);
};
