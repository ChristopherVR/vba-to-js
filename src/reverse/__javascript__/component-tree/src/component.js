var EventEmitter = require('events');
var util = require('util');
var nextId = 1;
function Component(props) {
	EventEmitter.call(this);
	this.id = 'c' + nextId++;
	this.props = props || {};
	this.children = [];
	this.state = this.getInitialState ? this.getInitialState() : {};
}
util.inherits(Component, EventEmitter);
Component.prototype.setState = function (patch) {
	var prev = this.state;
	this.state = Object.assign({}, prev, patch);
	this.emit('change', this.state, prev);
	return this;
};
Component.prototype.append = function () {
	for (var i = 0; i < arguments.length; i++) {
		arguments[i].parent = this;
		this.children.push(arguments[i]);
	}
	return this;
};
Component.prototype.render = function () {
	return '<' + this.tag() + this.attrs() + '>' + this.body() + '</' + this.tag() + '>';
};
Component.prototype.attrs = function () {
	var p = this.props;
	return Object.keys(p)
		.map(function (k) {
			return ' ' + k + '="' + p[k] + '"';
		})
		.join('');
};
Component.prototype.body = function () {
	return this.children
		.map(function (c) {
			return c.render();
		})
		.join('');
};
module.exports = Component;
