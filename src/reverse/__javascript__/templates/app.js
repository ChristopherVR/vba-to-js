'use strict';
// A template engine whose parser is a replace callback, a helper object with its own map, and spreads
// into library methods.
function compile(source) {
	const root = { kids: [] };
	const stack = [root];
	let last = 0;
	source.replace(/\{\{([#/]?)(\w+)(?:\|(\w+))?\}\}/g, (all, kind, name, filter, at) => {
		const top = stack[stack.length - 1];
		if (at > last) top.kids.push({ text: source.slice(last, at) });
		last = at + all.length;
		if (kind === '/') {
			const block = stack.pop();
			if (block.name !== name) throw new SyntaxError(`${name} closes ${block.name || 'nothing'}`);
		} else {
			const node = { kind, name, filter, kids: [] };
			top.kids.push(node);
			if (kind) stack.push(node);
		}
		return '';
	});
	if (last < source.length) root.kids.push({ text: source.slice(last) });
	if (stack.length > 1) throw new SyntaxError('open ' + stack.pop().name);

	const filters = { upper: (s) => String(s).toUpperCase(), count: (xs) => xs.length };
	const find = (scopes, name) => {
		for (let i = scopes.length - 1; i >= 0; i--) {
			const value = name === 'this' ? scopes[i] : scopes[i][name];
			if (value !== undefined) return value;
		}
	};
	const render = (kids, scopes) =>
		kids
			.map((n) => {
				if (n.text !== undefined) return n.text;
				const value = find(scopes, n.name);
				if (n.kind === '#')
					return (value || []).map((x) => render(n.kids, [...scopes, x])).join('');
				if (value === undefined) return '';
				return n.filter ? filters[n.filter](value) : String(value);
			})
			.join('');
	return (data) => render(root.kids, [data]);
}

const utils = {};
utils.map = function (list, f) {
	return list.map(f);
};
const joined = (lib) => lib.map([1, 2], (x) => x + 1);

const counter = {
	step: 2,
	times(x) {
		return x * this.step;
	},
};

class Page {
	constructor() {
		this.range = [0, Infinity];
	}
	limit(count, from = 0) {
		this.range = [from, from + count];
		return this;
	}
	of(list) {
		return list.slice(...this.range);
	}
}

exports.main = function () {
	const show = compile(
		'Hi {{name|upper}}!{{#items}} {{this}},{{/items}} ({{items|count}}{{none}})',
	);
	console.log(show({ name: 'ann', items: ['pen', 'cup'] }));
	console.log(show({ name: 'bo', items: [] }));
	for (const bad of ['{{#a}}x', '{{#a}}{{/b}}'])
		try {
			compile(bad);
		} catch (e) {
			console.log(e.name, e.message);
		}

	const double = (x) => x * 2;
	console.log(utils.map([1, 2], double), counter.times.call({ step: 3 }, 2));
	console.log(
		joined({ map: (list, f) => list.map(f).join('-') }),
		[3].map(counter.times, { step: 5 }),
	);

	const page = new Page();
	console.log(page.of([1, 2, 3]), page.limit(1, 1).of([1, 2, 3]), 'abcd'.slice(...[1, 3]));
	const power = [2, 5];
	console.log(Math.pow(...power), Math.max(...power));
};
