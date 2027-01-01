const walk = (n, f, d = 0) => {
	f(n, d);
	(n.kids || []).forEach((k) => walk(k, f, d + 1));
};
const tree = { id: 'r', kids: [{ id: 'a', kids: [{ id: 'b' }] }, { id: 'c' }] };
exports.show = function () {
	const out = [];
	walk(tree, (n, d) => out.push('-'.repeat(d) + n.id));
	console.log(out.join(' '));
	let found;
	walk(tree, (n) => {
		if (!found && n.id > 'a') found = n;
	});
	console.log(found.id, found.kids === undefined, JSON.stringify(tree));
};
