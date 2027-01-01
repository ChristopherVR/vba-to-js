var Component = require('./component');
var util = require('util');
function Box(p) {
	Component.call(this, p);
}
util.inherits(Box, Component);
Box.prototype.tag = function () {
	return 'div';
};
function Counter(p) {
	Component.call(this, p);
	this.clicks = 0;
}
util.inherits(Counter, Component);
Counter.prototype.getInitialState = function () {
	return { n: 0, step: 2 };
};
Counter.prototype.tag = function () {
	return 'button';
};
Counter.prototype.click = function () {
	this.clicks++;
	return this.setState({ n: this.state.n + this.state.step });
};
Counter.prototype.body = function () {
	return 'n=' + this.state.n + ' (' + this.clicks + ')';
};
exports.Box = Box;
exports.Counter = Counter;
