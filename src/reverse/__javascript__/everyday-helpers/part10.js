function fmt() {
	var a = Array.prototype.slice.call(arguments),
		s = a.shift();
	return s.replace(/%s/g, function () {
		return String(a.shift());
	});
}

exports.show = function () {
	console.log(fmt('%s is %s', 'x', 5));
};
