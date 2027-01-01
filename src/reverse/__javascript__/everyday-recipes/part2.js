function Stack() {
	this.items = [];
}
Stack.prototype.push = function (x) {
	this.items[this.items.length] = x;
};
Stack.prototype.pop = function () {
	var x = this.items[this.items.length - 1];
	this.items.length = Math.max(0, this.items.length - 1);
	return x;
};
Stack.prototype.isEmpty = function () {
	return !this.items.length;
};

exports.show = function () {
	var s = new Stack();
	s.push(1);
	s.push('b');
	console.log(s.pop(), s.pop(), s.pop(), s.isEmpty());
};
