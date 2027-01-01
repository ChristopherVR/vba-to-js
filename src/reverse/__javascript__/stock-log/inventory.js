module.exports = function createInventory(log) {
	var stock = {};
	function add(name, qty) {
		stock[name] = (stock[name] || 0) + qty;
		log.info('added ' + qty + ' ' + name);
	}
	function remove(name, qty) {
		if (!(name in stock) || stock[name] < qty) {
			log.warn('not enough ' + name);
			return false;
		}
		stock[name] -= qty;
		return true;
	}
	return {
		add: add,
		remove: remove,
		report: function () {
			var out = [];
			for (var k in stock) {
				if (stock.hasOwnProperty(k)) out.push(k + '=' + stock[k]);
			}
			return out.sort().join(';');
		},
	};
};
