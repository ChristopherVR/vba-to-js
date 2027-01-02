'use strict';
// A base class as libraries wrote it before `class`, with an `extend` that makes others of it.
var counter = 0;

function Model(attrs) {
	this.cid = 'c' + ++counter;
	this.attrs = Object.assign({}, this.defaults, attrs);
	this.initialize.apply(this, arguments);
}

Object.assign(Model.prototype, {
	initialize: function () {},
	get: function (key) {
		return this.attrs[key];
	},
	set: function (key, value) {
		this.attrs[key] = value;
		return this;
	},
});

Model.extend = function (protoProps, staticProps) {
	var parent = this;
	var child;
	if (protoProps && protoProps.hasOwnProperty('constructor')) {
		child = protoProps.constructor;
	} else {
		child = function () {
			return parent.apply(this, arguments);
		};
	}
	Object.assign(child, parent, staticProps);
	child.prototype = Object.create(parent.prototype);
	Object.assign(child.prototype, protoProps);
	child.prototype.constructor = child;
	child.__super__ = parent.prototype;
	return child;
};

module.exports = Model;
