'use strict';
// A virtual DOM: elements, components with state, a diff that gives patches.
function h(type, props) {
	var kids = [].slice.call(arguments, 2);
	return {
		type: type,
		props: props || {},
		kids: [].concat
			.apply([], kids)
			.filter(function (k) {
				return k !== null && k !== false && k !== undefined;
			})
			.map(function (k) {
				return typeof k === 'object' ? k : { type: '#text', text: String(k), props: {}, kids: [] };
			}),
	};
}
function expand(node, path, hooks) {
	if (typeof node.type === 'function') {
		hooks.begin(path);
		return expand(node.type(Object.assign({ children: node.kids }, node.props)), path + '>', hooks);
	}
	return Object.assign({}, node, {
		kids: node.kids.map(function (k, i) {
			return expand(k, path + '/' + i, hooks);
		}),
	});
}
function html(n) {
	if (n.type === '#text')
		return n.text.replace(/[<&]/g, function (c) {
			return { '<': '&lt;', '&': '&amp;' }[c];
		});
	var attrs = Object.keys(n.props)
		.filter(function (k) {
			return k !== 'key' && typeof n.props[k] !== 'function' && n.props[k] !== false;
		})
		.map(function (k) {
			return n.props[k] === true ? ' ' + k : ' ' + k + '="' + n.props[k] + '"';
		})
		.join('');
	return '<' + n.type + attrs + '>' + n.kids.map(html).join('') + '</' + n.type + '>';
}
function diff(a, b, path, out) {
	path = path || '$';
	out = out || [];
	if (!a) out.push(['add', path, html(b)]);
	else if (!b) out.push(['del', path]);
	else if (a.type !== b.type) out.push(['swap', path, html(b)]);
	else if (a.type === '#text') {
		if (a.text !== b.text) out.push(['text', path, b.text]);
	} else {
		var names = {};
		[a, b].forEach(function (n) {
			for (var k in n.props) names[k] = 1;
		});
		for (var k in names)
			if (typeof b.props[k] !== 'function' && a.props[k] !== b.props[k])
				out.push(['attr', path + '@' + k, b.props[k] === undefined ? null : b.props[k]]);
		for (var i = 0; i < Math.max(a.kids.length, b.kids.length); i++)
			diff(a.kids[i], b.kids[i], path + '.' + i, out);
	}
	return out;
}
function createApp(root) {
	var states = {},
		at = '',
		n = 0,
		tree = null,
		patches = [];
	var app = {
		useState: function (first) {
			var key = at + '#' + n++;
			if (!(key in states)) states[key] = typeof first === 'function' ? first() : first;
			return [
				states[key],
				function (v) {
					states[key] = typeof v === 'function' ? v(states[key]) : v;
					app.render();
				},
			];
		},
		render: function () {
			var next = expand(root(app), '', {
				begin: function (p) {
					at = p;
					n = 0;
				},
			});
			patches = diff(tree, next);
			tree = next;
			return app;
		},
		patches: function () {
			return patches;
		},
		html: function () {
			return html(tree);
		},
		find: function (test) {
			var found = null;
			(function walk(x) {
				if (found) return;
				if (test(x)) {
					found = x;
					return;
				}
				x.kids.forEach(walk);
			})(tree);
			return found;
		},
	};
	return app;
}
exports.main = function () {
	var app = createApp(function (app) {
		function Counter(p) {
			var s = app.useState(p.start || 0);
			return h(
				'button',
				{
					id: p.id,
					on: function () {
						s[1](function (v) {
							return v + p.by;
						});
					},
					hot: s[0] > 2,
				},
				p.children,
				': ',
				s[0],
			);
		}
		function List() {
			var s = app.useState(function () {
				return ['a<b'];
			});
			return h(
				'ul',
				{
					class: 'l',
					add: function (x) {
						s[1](s[0].concat(x));
					},
				},
				s[0].map(function (t, i) {
					return h('li', { key: i }, t);
				}),
			);
		}
		return h(
			'main',
			null,
			h(Counter, { id: 'one', by: 1 }, 'up'),
			h(Counter, { id: 'two', by: 5, start: 1 }, 'more'),
			h(List),
			null,
			0,
		);
	}).render();
	console.log(app.html());
	var click = function (id) {
		app
			.find(function (x) {
				return x.props.id === id;
			})
			.props.on();
		console.log(JSON.stringify(app.patches()));
	};
	click('one');
	click('two');
	click('two');
	app
		.find(function (x) {
			return x.type === 'ul';
		})
		.props.add(['x', 'y']);
	console.log(app.patches());
	console.log(app.html());
};
