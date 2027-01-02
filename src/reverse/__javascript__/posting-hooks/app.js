// A ledger with hooks in lists under their names, one of which is also the name of a method.
const { open, Ledger, version } = require('./lib/ledger.js');
const { format, describe } = require('./lib/money');

exports.main = function () {
	const ledger = open();
	const big = [];
	ledger.on('post', (entry, from) => {
		if (Math.abs(entry.cents) > 1000) big.push(`${entry.account}#${from.entries.length}`);
	});
	ledger.post('cash', 12.5, 'start');
	ledger.post('food', -3.335);
	ledger.post('cash', -20);
	console.log(format(ledger.balance()), format(ledger.balance('cash'), 'EUR '), big.join());
	console.log(ledger instanceof Ledger, version, JSON.stringify(ledger.entries[1]));
	console.log(describe(ledger), describe({}), describe({ post: 3 }), describe({ post: () => 7 }));
	console.log(Ledger.isOne(ledger), Ledger.isOne({}), Ledger.isOne(null), Ledger.isMarked(ledger));
	console.log(Ledger.isMarked({ entries: [] }), ledger.mark);
};
