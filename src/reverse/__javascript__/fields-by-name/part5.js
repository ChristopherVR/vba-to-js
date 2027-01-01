const o = { items: [1, 2], total: 3 };
const upd = (o) => {
	o.items[0] = 10;
	o.total = o.items[0] + o.items[1];
	return o;
};
exports.show = function () {
	console.log(o.items, o.total, upd(o).total, o.items);
	const m = new Map([['a', [1]]]);
	const grow = () => {
		m.get('a').push(2);
		return m.size;
	};
	console.log(m, grow(), m.get('a'));
};
