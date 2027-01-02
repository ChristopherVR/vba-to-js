'use strict';
// An INI reader that puts texts, objects and lists in one place, and a table sorted by several keys.
function ini(text) {
	const out = {};
	let at = out;
	text.split(/\r?\n/).forEach((line, no) => {
		line = line.replace(/[;#].*$/, '').trim();
		if (!line) return;
		let m;
		if ((m = line.match(/^\[([^\]]+)\]$/))) {
			at = m[1].split('.').reduce((o, k) => o[k] || (o[k] = {}), out);
		} else if ((m = line.match(/^([^=]+?)\s*=\s*(.*)$/))) {
			const [, k, v] = m;
			const value = /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v.replace(/^"(.*)"$/, '$1');
			if (k.endsWith('[]')) (at[k.slice(0, -2)] = at[k.slice(0, -2)] || []).push(value);
			else at[k] = value;
		} else throw new SyntaxError(`line ${no + 1}: ${line}`);
	});
	return out;
}

const UNITS = { d: 86400, h: 3600, m: 60, s: 1 };
const showTime = (t) =>
	Object.entries(UNITS)
		.reduce((all, [unit, size]) => {
			const n = Math.floor(t / size);
			t %= size;
			return n ? [...all, n + unit] : all;
		}, [])
		.join(' ') || '0s';

const sorter = (spec) => {
	const keys = spec
		.split(',')
		.map((k) => k.trim())
		.map((k) => ({ k: k.replace(/^-/, ''), d: k[0] === '-' ? -1 : 1 }));
	return (a, b) =>
		keys.reduce(
			(r, { k, d }) => r || d * (typeof a[k] === 'string' ? a[k].localeCompare(b[k]) : a[k] - b[k]),
			0,
		);
};

class Row {
	constructor(name, size) {
		this.name = name;
		this.size = size;
	}
}
const copy = (x) => ({ ...x, copied: true });

exports.main = function () {
	const text =
		'a = 1\n; note\n[db.main]\nhost = "x y" # c\nport=5432\n[db]\nlist[] = a\nlist[] = 2.5\n';
	console.log(JSON.stringify(ini(text)));
	try {
		ini('ok=1\nbroken');
	} catch (e) {
		console.log(e.name, e.message);
	}
	console.log(showTime(93784), showTime(0));
	const rows = [
		{ n: 'b', v: 2 },
		{ n: 'a', v: 2 },
		{ n: 'c', v: 9 },
	];
	const names = rows.slice().sort(sorter('-v, n'));
	console.log(
		names.map((r) => r.n).join(''),
		rows.sort(sorter('n')).map((r) => r.v),
	);
	console.log(copy(new Row('r', 3)), copy({ q: 1 }));
};
