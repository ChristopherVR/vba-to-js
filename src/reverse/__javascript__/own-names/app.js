// Methods that call themselves by the name of their function, members that are wrapped while the
// program runs, and folders read with options.
'use strict';
const fs = require('fs');
const path = require('path');

function Tree() {
	this.root = null;
}
Tree.prototype = {
	constructor: Tree,
	insert: function (key) {
		const node = { key: key, left: null, right: null };
		let at = this.root;
		if (!at) this.root = node;
		while (at) {
			const side = key < at.key ? 'left' : 'right';
			if (!at[side]) {
				at[side] = node;
				break;
			}
			at = at[side];
		}
		return this;
	},
	height: function h(node) {
		if (node === undefined) node = this.root;
		return node ? 1 + Math.max(h.call(this, node.left), h.call(this, node.right)) : 0;
	},
	walk: function (visit, node) {
		node = arguments.length > 1 ? node : this.root;
		if (!node) return;
		this.walk(visit, node.left);
		visit(node.key);
		this.walk(visit, node.right);
	},
};

const maths = {
	unit: 2,
	up: function up(n) {
		return n ? 1 + up.call(this, n - 1) : this.unit;
	},
};

/** A store whose `run` goes through what wraps it. */
function store(...layers) {
	let total = 0;
	const api = {
		get: () => total,
		run: (n) => {
			total += n;
			return total;
		},
	};
	const first = api.run;
	api.run = (n) => first(n * 2);
	api.run = layers.reverse().reduce((next, layer) => layer(api)(next), api.run);
	return api;
}

function files(folder, visit) {
	fs.readdirSync(folder, { withFileTypes: true }).forEach((entry) => {
		const at = path.join(folder, entry.name);
		if (entry.isDirectory()) files(at, visit);
		else visit(at);
	});
}

exports.main = function main() {
	const tree = new Tree();
	[5, 2, 8, 1, 9, 10].forEach((n) => tree.insert(n));
	const keys = [];
	tree.walk((k) => keys.push(k));
	console.log(keys.join(), tree.height(), maths.up(3));

	const seen = [];
	const log = (api) => (next) => (n) => {
		seen.push('before ' + api.get());
		return next(n);
	};
	const more = () => (next) => (n) => next(n + 1);
	const s = store(log, more);
	console.log(s.run(1), s.run(2), seen.join());

	const root = path.join(require('os').tmpdir(), 'vba-to-js-own-names');
	fs.rmSync(root, { recursive: true, force: true });
	fs.mkdirSync(path.join(root, 'b', 'c'), { recursive: true });
	fs.writeFileSync(path.join(root, 'a.txt'), 'x');
	fs.writeFileSync(path.join(root, 'b', 'c', 'd.txt'), 'yy');
	const found = [];
	files(root, (f) => found.push(path.relative(root, f).split(path.sep).join('/')));
	console.log(found.join());
	const tree2 = fs.readdirSync(root, { recursive: true });
	console.log(tree2.map((f) => f.split(path.sep).join('/')).join());
	fs.rmSync(root, { recursive: true });
};
