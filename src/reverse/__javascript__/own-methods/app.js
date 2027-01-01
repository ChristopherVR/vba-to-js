// Objects with methods of their own that are named like those of arrays and texts.
function LinkedList() {
	var head = null;
	this.push = function (v) {
		head = { v: v, next: head };
		return this;
	};
	this.reverse = function () {
		var before = null;
		while (head) {
			var next = head.next;
			head.next = before;
			before = head;
			head = next;
		}
		head = before;
		return this;
	};
	this.slice = function (n) {
		var out = [];
		for (var at = head; at && out.length < n; at = at.next) out.push(at.v);
		return out;
	};
}

const table = {
	reverse: () => 'own reverse',
	join: (by) => 'own join ' + by,
	push: () => 'own push',
};
const turned = (x) => x.reverse();
const joined = (x) => x.join('-');

// What gives the object is called once, whichever of the two it gives.
let asked = 0;
const next = (o) => {
	asked++;
	return o;
};
const added = (o) => next(o).items.push(1);
const keep = (lists, key) => lists.get(key).push(7);
const size = (o) => (o && 'size' in o ? o.size : 'none');

exports.main = function () {
	const list = new LinkedList().push(1).push(2).push('c');
	console.log(list.slice(2), list.slice(9).length);
	console.log(list.reverse().slice(9), list.push(4).reverse().slice(1));
	console.log(turned(table), turned([1, 2, 3]), joined(table), joined([1, 2]));
	console.log(btoa('own'), atob('b3du'));
	const box = { items: [0] };
	console.log(added(box), box.items, added({ items: table }), asked);
	const lists = new Map([['a', [1]]]);
	keep(lists, 'a');
	console.log(lists.get('a'), size(null), size({}), size({ size: 3 }));
};
