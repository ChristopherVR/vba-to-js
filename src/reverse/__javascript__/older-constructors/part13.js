switch (1) {
	case 1:
		var x = 5;
}
try {
	throw new Error('q');
} catch (e) {
	var m = e.message;
}
exports.show = function () {
	console.log(x, m);
};
