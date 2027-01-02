// Lists that two places hold, in plain JavaScript: caches, graphs, trees and indexes.
'use strict';

const cache = {};
function bucket(key) {
	if (!cache[key]) cache[key] = [];
	return cache[key];
}

function Graph() {
	this.near = {};
}
Graph.prototype.edge = function (a, b) {
	this.of(a).push(b);
	this.of(b).push(a);
	return this;
};
Graph.prototype.of = function (name) {
	return this.near[name] || (this.near[name] = []);
};

/** Entries that an index and a list hold. */
const byId = {};
const all = [];
function tag(id, text) {
	let entry = byId[id];
	if (!entry) {
		entry = byId[id] = { id: id, tags: [] };
		all.push(entry);
	}
	entry.tags.push(text);
}

function build(pairs) {
	const nodes = {};
	const roots = [];
	pairs.forEach((p) => {
		nodes[p[0]] = { name: p[0], kids: [] };
	});
	pairs.forEach((p) => {
		(p[1] ? nodes[p[1]].kids : roots).push(nodes[p[0]]);
	});
	return roots;
}
function show(node) {
	return node.name + (node.kids.length ? '(' + node.kids.map(show).join(' ') + ')' : '');
}

/** Lists in lists, with texts beside them. */
function nested(text) {
	const stack = [[]];
	const root = stack[0];
	text.split('').forEach((c) => {
		if (c === '(') {
			const inner = [];
			stack[stack.length - 1].push(inner);
			stack.push(inner);
		} else if (c === ')') stack.pop();
		else stack[stack.length - 1].push(c);
	});
	return root;
}

function registry() {
	const r = {};
	r.list = [];
	r.add = function (x) {
		r.list.push(x);
		return r;
	};
	return r;
}

/** Sections, whose keys hold texts, numbers or lists. */
function ini(source) {
	const out = {};
	let section = out;
	for (const raw of source.split('\n')) {
		const line = raw.trim();
		if (!line || line.startsWith(';')) continue;
		const head = line.match(/^\[(.+)\]$/);
		if (head) {
			section = out[head[1]] ??= {};
			continue;
		}
		const at = line.indexOf('=');
		let key = line.slice(0, at).trim();
		const value = line.slice(at + 1).trim();
		if (key.endsWith('[]')) {
			key = key.slice(0, -2);
			(section[key] ??= []).push(value);
		} else section[key] = /^\d+$/.test(value) ? +value : value;
	}
	return out;
}

/** A list in one of two objects, and a name for it. */
function either(first) {
	const a = {};
	const b = {};
	const c = first ? a : b;
	c.list = [];
	const list = c.list;
	list.push(1);
	c.list.push(2);
	return [a, b, list];
}

exports.main = function main() {
	bucket('x').push(1);
	bucket('x').push(2);
	bucket('y').push(3);
	console.log(cache.x.join(), bucket('y').length, Object.keys(cache).join());

	const g = new Graph().edge('a', 'b').edge('a', 'c');
	console.log(g.of('a').join(), g.of('c').join(), JSON.stringify(g.near));

	tag('p', 'one');
	tag('q', 'two');
	tag('p', 'three');
	console.log(all.map((e) => e.id + ':' + e.tags.join('+')).join(' '));

	const roots = build([
		['a', null],
		['b', 'a'],
		['c', 'a'],
		['d', 'b'],
	]);
	console.log(roots.map(show).join());
	console.log(JSON.stringify(nested('(a(bc)d)e')));

	const r = registry();
	const list = r.list;
	r.add(1).add(2);
	console.log(list.length, r.list.join());

	const settings = ini('[main]\nname = demo\nsize=10\n; note\n[paths]\nlist[] = a\nlist[] = b');
	console.log(JSON.stringify(settings), settings.main.size + 1, settings.paths.list.length);
	console.log(JSON.stringify(either(true)), JSON.stringify(either(false)));
};
