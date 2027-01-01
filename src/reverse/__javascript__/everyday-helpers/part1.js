function walk(out) {
	function go(i) {
		if (i > 2) return;
		out.push(i);
		go(i + 1);
	}
	go(0);
}

exports.show = function () {
	var o = [];
	walk(o);
	console.log(o);
	var p = [9];
	walk(p);
	walk(p);
	console.log(p);
};
