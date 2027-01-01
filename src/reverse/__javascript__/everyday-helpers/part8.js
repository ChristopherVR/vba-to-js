function Queue() {
	var items = [];
	this.enqueue = function (x) {
		items.push(x);
		return this;
	};
	this.dequeue = function () {
		return items.shift();
	};
	this.size = function () {
		return items.length;
	};
}

exports.show = function () {
	var q = new Queue();
	q.enqueue(1).enqueue(2);
	console.log(q.dequeue(), q.size(), q.dequeue(), q.dequeue());
};
