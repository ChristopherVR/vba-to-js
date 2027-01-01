var Cart = function () {
	if (!(this instanceof Cart)) return new Cart();
	this.items = [];
};
Cart.prototype.add = function (n, p, q) {
	q = q || 1;
	for (var i = 0; i < this.items.length; i++)
		if (this.items[i].n === n) {
			this.items[i].q += q;
			return this;
		}
	this.items.push({ n: n, p: p, q: q });
	return this;
};
Cart.prototype.total = function () {
	return this.items.reduce(function (s, i) {
		return s + i.p * i.q;
	}, 0);
};

exports.show = function () {
	var c = Cart().add('a', 2).add('b', 3, 2).add('a', 2);
	console.log(c.total(), c.items);
};
