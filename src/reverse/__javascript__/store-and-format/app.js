var store = (function () {
	var data = {},
		listeners = [];
	function notify(key) {
		for (var i = 0; i < listeners.length; i++) listeners[i].call(null, key, data[key]);
	}
	return {
		get: function (key, fallback) {
			return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : fallback;
		},
		set: function (key, value) {
			var old = data[key];
			data[key] = value;
			if (old !== value) notify(key);
			return this;
		},
		remove: function (key) {
			delete data[key];
			notify(key);
		},
		subscribe: function (fn) {
			listeners.push(fn);
			return function () {
				listeners.splice(listeners.indexOf(fn), 1);
			};
		},
		keys: function () {
			return Object.keys(data).sort();
		},
	};
})();
var format = function (str) {
	var args = Array.prototype.slice.call(arguments, 1);
	return str.replace(/%([sd])/g, function (_, t) {
		var v = args.shift();
		return t === 'd' ? Number(v).toFixed(1) : String(v);
	});
};
exports.main = function () {
	var log = [];
	var stop = store.subscribe(function (k, v) {
		log.push(format('%s=%s', k, v));
	});
	store.set('b', 1).set('a', 'x').set('b', 1).set('b', 2);
	store.remove('a');
	stop();
	store.set('z', null);
	console.log(log, store.keys(), store.get('a', 'none'), store.get('z', 'none'));
	console.log(format('%s costs %d', 'tea', '2.25'));
	var i = 10,
		parts = [];
	do {
		parts.push(i % 3 ? i : '[' + i + ']');
	} while (--i > 5);
	console.log(parts.join(' '));
	outer: for (var x = 1; x < 5; x++) {
		for (var y = 1; y < 5; y++) {
			if (x * y === 6) {
				console.log('found', x, y);
				break outer;
			}
			if (y > x) continue outer;
		}
	}
};
