function Stack() {
	if (!(this instanceof Stack)) return new Stack();
	this.items = [];
}
Stack.prototype.push = function () {
	for (var i = 0; i < arguments.length; i++) this.items.push(arguments[i]);
	return this.items.length;
};
Stack.prototype.pop = function () {
	return this.items.pop();
};
Object.defineProperty(Stack.prototype, 'top', {
	get: function () {
		return this.items[this.items.length - 1];
	},
});
exports.show = function () {
	var s = Stack();
	console.log(s.push(1, 2, 3), s.pop(), s.top, s.items);
	s.pop();
	s.pop();
	console.log(s.pop(), s.top);
};
