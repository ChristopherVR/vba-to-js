function heapPush(h, x) {
	h.push(x);
	var i = h.length - 1;
	while (i > 0) {
		var p = (i - 1) >> 1;
		if (h[p] <= h[i]) break;
		var t = h[p];
		h[p] = h[i];
		h[i] = t;
		i = p;
	}
}
function heapPop(h) {
	var top = h[0],
		last = h.pop();
	if (h.length) {
		h[0] = last;
		var i = 0;
		while (true) {
			var l = 2 * i + 1,
				r = l + 1,
				m = i;
			if (l < h.length && h[l] < h[m]) m = l;
			if (r < h.length && h[r] < h[m]) m = r;
			if (m === i) break;
			var t = h[m];
			h[m] = h[i];
			h[i] = t;
			i = m;
		}
	}
	return top;
}

exports.show = function () {
	var h = [];
	[5, 1, 4, 2].forEach(function (x) {
		heapPush(h, x);
	});
	var o = [];
	while (h.length) o.push(heapPop(h));
	console.log(o);
};
