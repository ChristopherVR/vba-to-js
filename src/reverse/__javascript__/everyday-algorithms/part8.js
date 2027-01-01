var store = (function () {
	var data = {};
	function key(k) {
		return 'k:' + k;
	}
	return {
		set: function (k, v) {
			data[key(k)] = v;
		},
		get: function (k, d) {
			return key(k) in data ? data[key(k)] : d;
		},
		remove: function (k) {
			delete data[key(k)];
		},
		keys: function () {
			return Object.keys(data);
		},
	};
})();

exports.show = function () {
	store.set('a', 1);
	store.set('b', [2]);
	console.log(store.get('a'), store.get('x', 'none'), store.keys());
	store.remove('a');
	console.log(store.get('a'), store.keys().length);
};
