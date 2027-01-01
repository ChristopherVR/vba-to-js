var util = require('util');
var EventEmitter = require('./emitter');
function Inventory(opts) {
	EventEmitter.call(this);
	this.limit = (opts && opts.limit) || 1;
	this.items = {};
	this.total = 0;
}
util.inherits(Inventory, EventEmitter);
Inventory.prototype.add = function (sku, qty, price) {
	var it = this.items[sku] || (this.items[sku] = { qty: 0, price: price });
	it.qty += qty;
	return this;
};
Inventory.prototype.sell = function (sku, n) {
	var it = this.items[sku];
	if (!it) {
		var e = new Error('no ' + sku);
		e.code = 'ENOITEM';
		throw e;
	}
	if (it.qty < n) throw new Error('only ' + it.qty + ' of ' + sku);
	it.qty -= n;
	this.total += n * it.price;
	this.emit('sold', sku, n);
	if (it.qty < this.limit) this.emit('low', sku, it.qty);
	return n * it.price;
};
Inventory.prototype.report = function () {
	var self = this;
	return (
		Object.keys(this.items)
			.sort()
			.map(function (k) {
				return k + ':' + self.items[k].qty;
			})
			.join(', ') +
		' = ' +
		this.total.toFixed(2)
	);
};
module.exports = Inventory;
