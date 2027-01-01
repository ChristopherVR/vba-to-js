function csv(t) {
	return t.split('\n').map(function (l) {
		return l.split(',');
	});
}
function toObjects(rows) {
	var h = rows[0];
	return rows.slice(1).map(function (r) {
		var o = {};
		h.forEach(function (k, i) {
			o[k] = r[i];
		});
		return o;
	});
}

exports.show = function () {
	console.log(toObjects(csv('a,b\n1,2\n3')));
};
