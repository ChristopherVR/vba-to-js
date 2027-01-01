function sched(tasks) {
	var done = {},
		out = [];
	function visit(n, path) {
		if (done[n]) return;
		if (path.indexOf(n) >= 0) throw new Error('cycle: ' + path.concat(n).join('>'));
		(tasks[n] || []).forEach(function (d) {
			visit(d, path.concat(n));
		});
		done[n] = true;
		out.push(n);
	}
	Object.keys(tasks).forEach(function (n) {
		visit(n, []);
	});
	return out;
}

exports.show = function () {
	console.log(sched({ a: ['b'], b: ['c'], c: [] }));
	try {
		sched({ a: ['b'], b: ['a'] });
	} catch (e) {
		console.log(e.message);
	}
};
