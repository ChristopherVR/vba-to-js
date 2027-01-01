// Linked list, queue and sorting in old style.
function Node(v) {
	this.value = v;
	this.next = null;
}
function List() {
	this.head = null;
	this.length = 0;
}
List.prototype.push = function (v) {
	var n = new Node(v),
		c = this.head;
	if (!c) this.head = n;
	else {
		while (c.next) c = c.next;
		c.next = n;
	}
	this.length++;
	return this;
};
List.prototype.each = function (fn) {
	var c = this.head,
		i = 0;
	while (c) {
		if (fn(c.value, i++) === false) break;
		c = c.next;
	}
};
List.prototype.reverse = function () {
	var p = null,
		c = this.head,
		t;
	while (c) {
		t = c.next;
		c.next = p;
		p = c;
		c = t;
	}
	this.head = p;
	return this;
};
List.prototype.toArray = function () {
	var out = [];
	this.each(function (v) {
		out.push(v);
	});
	return out;
};
function bubble(a) {
	a = a.slice();
	for (var i = 0; i < a.length; i++)
		for (var j = 0; j < a.length - i - 1; j++)
			if (a[j] > a[j + 1]) {
				var t = a[j];
				a[j] = a[j + 1];
				a[j + 1] = t;
			}
	return a;
}
function quick(a) {
	if (a.length < 2) return a;
	var p = a[0],
		l = [],
		r = [];
	for (var i = 1; i < a.length; i++) (a[i] < p ? l : r).push(a[i]);
	return quick(l).concat(p, quick(r));
}
exports.main = function () {
	var l = new List();
	l.push(3).push(1).push(2);
	console.log(l.toArray(), l.length);
	console.log(l.reverse().toArray().join('>'));
	l.each(function (v, i) {
		console.log(i, v);
		return i < 1;
	});
	console.log(bubble([5, 2, 9, 1]), quick([5, 2, 9, 1, 5]));
	console.log(bubble(['b', 'a']));
};
