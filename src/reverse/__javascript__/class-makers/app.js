'use strict';
// Functions that make a class: what each call gives is made once, and every object shares it.
function makeLog(entries) {
	class Log {
		add(entry) {
			entries.push(entry);
			return entries.length;
		}
	}
	return Log;
}
const Short = makeLog([]);
const Long = makeLog([1, 2]);

let calls = 0;
function next() {
	calls++;
	return calls;
}
let step = 1;
function makeFixed(value) {
	return class {
		get() {
			return value;
		}
	};
}
const First = makeFixed(next());
const Stepped = makeFixed(step);
step = 5;

function makeList(spec) {
	var spec = spec || {};
	var List = function () {
		this.size = spec.size || 7;
	};
	List.prototype.add = function (item) {
		spec.items.push(item);
		return spec.items.join();
	};
	List.prototype.kind = spec.kind;
	return List;
}
const Items = makeList({ kind: 'items', items: [0], size: 2 });
const Plain = makeList();

var count = 0;
function makeNumbered(name) {
	count++;
	var id = count;
	var made = 0;
	var Numbered = function () {
		made++;
		this.label = name + id + '.' + made;
	};
	Numbered.total = function () {
		return made;
	};
	return Numbered;
}
const Left = makeNumbered('left');
const Right = makeNumbered('right');

const settings = { rate: 2 };
function makePriced(options) {
	var Priced = function (amount) {
		this.amount = amount;
	};
	Priced.prototype.total = function () {
		return this.amount * options.rate;
	};
	return Priced;
}
const Priced = makePriced(settings);

function makeError(name, code) {
	return class extends Error {
		constructor(message) {
			super(message);
			this.name = name;
			this.code = code;
		}
	};
}
const NotFound = makeError('NotFound', 404);
const Refused = makeError('Refused', 403);

exports.main = function () {
	const log = new Short();
	log.add('a');
	log.add('b');
	console.log(new Short().add('c'), new Long().add(3));

	const first = new First();
	console.log(first.get(), first.get(), calls, new Stepped().get(), step);

	const items = new Items();
	items.add(1);
	console.log(items.add(2), items.kind, items.size, new Plain().size);

	new Left();
	console.log(new Left().label, new Right().label, Left.total(), Right.total(), count);

	const priced = new Priced(3);
	const before = priced.total();
	settings.rate = 5;
	console.log(before, priced.total());

	for (const Kind of ['found', 'refused']) {
		try {
			throw Kind === 'found' ? new NotFound('no page') : new Refused('no entry');
		} catch (e) {
			console.log(e.name, e.code, e.message, e instanceof NotFound);
		}
	}
};
