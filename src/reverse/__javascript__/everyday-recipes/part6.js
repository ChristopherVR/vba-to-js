function Node(v) {
	this.v = v;
	this.l = null;
	this.r = null;
}
function Tree() {
	this.root = null;
}
Tree.prototype.add = function (v) {
	var n = new Node(v);
	if (!this.root) {
		this.root = n;
		return this;
	}
	var c = this.root;
	while (true) {
		if (v < c.v) {
			if (!c.l) {
				c.l = n;
				break;
			}
			c = c.l;
		} else {
			if (!c.r) {
				c.r = n;
				break;
			}
			c = c.r;
		}
	}
	return this;
};
Tree.prototype.walk = function (f) {
	(function go(n) {
		if (!n) return;
		go(n.l);
		f(n.v);
		go(n.r);
	})(this.root);
};

exports.show = function () {
	var out = [];
	new Tree()
		.add(5)
		.add(2)
		.add(8)
		.add(1)
		.walk(function (v) {
			out.push(v);
		});
	console.log(out);
};
