// An emitter whose methods other constructor functions get, in the ways older libraries write it.
function Emitter() {}
Emitter.prototype.on = function (name, f, on) {
	(this._events = this._events || {})[name] = (this._events[name] || []).concat({ f: f, on: on });
	return this;
};
Emitter.prototype.emit = function (name) {
	var args = [].slice.call(arguments, 1);
	((this._events || {})[name] || []).forEach(function (h) {
		h.f.apply(h.on || null, args);
	});
	return this;
};
Emitter.prototype.kind = function () {
	return 'emitter';
};

function mixin(C) {
	for (var k in Emitter.prototype) C.prototype[k] = Emitter.prototype[k];
	return C;
}

function Model(name) {
	this.name = name;
}
mixin(Model);

function View() {
	this.h = {};
}
Object.assign(View.prototype, Emitter.prototype, {
	twice: function (n) {
		return this.emit('draw', n).emit('draw', n + 1);
	},
});
View.prototype.kind = function () {
	return 'view';
};

function defaults(a, b) {
	if (arguments.length < 2) b = 5;
	return a + b;
}

exports.main = function () {
	var log = [];
	new Model('m')
		.on('set', function (x, y) {
			log.push(this.name + x + y);
		}, { name: 'ctx' })
		.on('set', function (x) {
			log.push(x);
		})
		.emit('set', 1, 2)
		.emit('none');
	var v = new View();
	v.on('draw', function (n) {
		log.push('draw' + n);
	}).twice(3);
	console.log(log.join(), v.kind(), new Model('q').kind());
	console.log(defaults.length, defaults(1), defaults(1, 1));
	var table = [{ f: function (a) { return a; }, on: undefined }];
	console.log(table.map(function (h) { return h.f.apply(h.on || null, [7]); }).join());
};
