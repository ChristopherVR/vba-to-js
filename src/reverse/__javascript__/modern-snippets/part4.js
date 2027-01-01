function* ids(p) {
	let n = 0;
	while (true) yield `${p}${n++}`;
}

exports.show = function () {
	const g = ids('u');
	console.log(g.next().value, g.next().value);
	const take = (it, n) => {
		const o = [];
		for (const x of it) {
			if (o.length >= n) break;
			o.push(x);
		}
		return o;
	};
	console.log(take(ids('k'), 3));
};
