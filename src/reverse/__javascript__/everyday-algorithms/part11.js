function Trie() {
	this.root = {};
}
Trie.prototype.add = function (w) {
	var n = this.root;
	for (var i = 0; i < w.length; i++) {
		n = n[w[i]] || (n[w[i]] = {});
	}
	n.end = true;
};
Trie.prototype.has = function (w) {
	var n = this.root;
	for (var i = 0; i < w.length; i++) {
		n = n[w[i]];
		if (!n) return false;
	}
	return !!n.end;
};

exports.show = function () {
	var t = new Trie();
	t.add('cat');
	t.add('car');
	console.log(t.has('cat'), t.has('ca'), t.has('dog'), JSON.stringify(t.root));
};
