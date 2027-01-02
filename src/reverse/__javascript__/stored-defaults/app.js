// Lists and objects that are made when they are first needed, and regular expressions kept in lists.
'use strict';

/** An event mixin, as older libraries write it. */
const events = {
	on: function (name, handler) {
		this._events = this._events || {};
		if (!this._events[name]) this._events[name] = [];
		this._events[name].push(handler);
		return this;
	},
	once: function (name, handler) {
		const list = (this._events = this._events || {});
		(list[name] = list[name] || []).push(handler);
		return this;
	},
	emit: function (name, value) {
		const list = (this._events && this._events[name]) || [];
		list.forEach((handler) => handler.call(this, value));
		return list.length;
	},
};

function Model(name) {
	this.name = name;
}
Object.assign(Model.prototype, events);

/** Groups, with the list of each made at its first item. */
function groupBy(rows, key) {
	const groups = {};
	rows.forEach((row) => {
		(groups[row[key]] || (groups[row[key]] = [])).push(row.n);
	});
	const first = groups.a || (groups.a = []);
	first.push(0);
	return groups;
}

const csv = {
	parse(text) {
		const [names, ...rest] = text.split('\n').map((line) => line.split(','));
		return rest.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i] ?? null])));
	},
	stringify(rows) {
		const keys = Object.keys(rows[0]);
		const quote = (v) => (/[" ]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : (v ?? ''));
		return [keys, ...rows.map((r) => keys.map((k) => r[k]))]
			.map((r) => r.map(quote).join(','))
			.join('\n');
	},
};

/** Rules whose pattern is a text or a regular expression. */
const rules = [
	{ from: /\d+/g, to: 'N' },
	{ from: /[aeiou]/, to: '*' },
	{ from: 'z', to: 'Z' },
	{ from: '.', to: '!' },
	{ from: /-(\w)/g, to: (_, c) => c.toUpperCase() },
];

const routes = [
	{ path: /^\/users\/(\d+)$/, name: 'user' },
	{ path: /^\/$/, name: 'home' },
];

function route(url) {
	for (let i = 0; i < routes.length; i++) {
		const found = url.match(routes[i].path);
		if (found) return routes[i].name + (found[1] ? ' ' + found[1] : '');
	}
	return 'none';
}

exports.main = function main() {
	const seen = [];
	const m = new Model('box');
	m.on('change', function (v) {
		seen.push(this.name + ' ' + v);
	});
	m.once('change', (v) => seen.push('again ' + v));
	console.log(m.emit('change', 1), m.emit('other', 2), seen.join());

	const groups = groupBy(
		[
			{ k: 'a', n: 1 },
			{ k: 'b', n: 2 },
			{ k: 'a', n: 3 },
		],
		'k',
	);
	console.log(groups.a.join(), groups.b.join());

	const rows = csv.parse('id,name\n1,Ann Lee\n2');
	console.log(rows.length, rows[1].name);
	console.log(csv.stringify(rows));

	let text = 'ab.c 12 34 zz fast-food';
	rules.forEach((rule) => {
		text = text.replace(rule.from, rule.to);
		console.log(text);
	});
	console.log('a1b22c'.split(rules[0].from).join(), 'xaz'.search(rules[1].from));
	console.log(['/users/42', '/', '/x'].map(route).join());
};
