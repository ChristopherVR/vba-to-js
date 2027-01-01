'use strict';
const { total, Basket } = require('./lib');
const util = require('./util.js');
function main() {
	const b = new Basket();
	b.add(2, 3);
	b.add(1.5, 4);
	console.log(total(b), util.money(total(b)), util.VERSION);
}
module.exports = { main };
