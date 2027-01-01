var EventEmitter = require('./emitter');
var Inventory = require('./inventory');
exports.main = function () {
	var inv = new Inventory({ limit: 3 });
	inv.on('low', function (sku, left) {
		console.log('low', sku, left);
	});
	inv.once('sold', function () {
		console.log('first sale', arguments.length, this === inv);
	});
	inv.add('pen', 5, 1.5).add('ink', 4, 7.25);
	['pen', 'pen', 'ink', 'cap'].forEach(function (sku, i) {
		try {
			console.log(inv.sell(sku, i + 1));
		} catch (err) {
			console.log(err.code || 'none', err.message);
		}
	});
	console.log(inv.report());
	console.log(inv instanceof EventEmitter, inv.hasOwnProperty('items'), typeof inv.emit);
	for (var k in inv.items) {
		if (Object.prototype.hasOwnProperty.call(inv.items, k)) console.log(k, inv.items[k].qty);
	}
};
