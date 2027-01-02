'use strict';
// Paths that are looked up with reduce, methods lent to map and bind, and a parser whose functions
// share the list they are given.
const at = (path, from = {}) => {
	const found = path.split('.').reduce((o, key) => o?.[key], from);
	return found === undefined ? `[${path}]` : found;
};
const texts = { en: { hi: 'Hello', menu: { open: 'Open' } } };
const first = (path, langs) =>
	langs
		.map((l) => path.split('.').reduce((o, key) => (o == null ? o : o[key]), texts[l]))
		.find((x) => x != null);

const counter = {
	step: 1,
	entry(n) {
		return n + this.step;
	},
};

class Sheet {
	constructor() {
		this.cells = new Map();
		this.users = new Map();
	}
	set(name, source) {
		const cell = { source, uses: [] };
		this.cells.set(name, cell);
		cell.parts = this.parse(source, cell.uses);
		for (const use of cell.uses) {
			if (!this.users.has(use)) this.users.set(use, new Set());
			this.users.get(use).add(name);
		}
		return this;
	}
	parse(source, uses) {
		const words = source.split(' ');
		let i = 0;
		const use = (name) => {
			if (!uses.includes(name)) uses.push(name);
			return { name };
		};
		const atom = () => (/^[a-z]/.test(words[i]) ? use(words[i++]) : { value: +words[i++] });
		const chain = (next) => () => {
			const out = [next()];
			while (words[i] === '+') {
				i++;
				out.push(next());
			}
			return out;
		};
		return chain(atom)();
	}
}

const wrap = (text, width) =>
	text.split(' ').reduce((lines, word) => {
		const last = lines[lines.length - 1];
		if (last && (last + ' ' + word).length <= width) lines[lines.length - 1] = last + ' ' + word;
		else lines.push(word);
		return lines;
	}, []);

exports.main = function () {
	console.log(at('a', { a: 1 }), at('b.c', { b: { c: 'deep' } }), at('b.x.y', { b: {} }), at('z'));
	console.log(first('menu.open', ['pl', 'en']), first('hi', ['en']), first('no.such', ['en']));

	console.log([1, 2].map(counter.entry, counter), [1, 2].map(counter.entry, { step: 10 }));
	const by5 = counter.entry.bind({ step: 5 });
	console.log(
		by5(1),
		[1].map(by5),
		[3, 4].filter(
			function (x) {
				return x > this.min;
			},
			{ min: 3 },
		),
	);

	const sheet = new Sheet().set('total', 'a + 2 + b + a').set('b', 'a');
	console.log(
		sheet.cells.get('total').uses,
		[...sheet.users.get('a')],
		sheet.cells.get('total').parts,
	);

	const row = ['pen', 'writes on paper', ''].map((text) => wrap(text, 9));
	for (let y = 0; y < Math.max(...row.map((c) => c.length)); y++)
		console.log('|' + row.map((c) => (c[y] || '').padEnd(9)).join('|') + '|');
};
