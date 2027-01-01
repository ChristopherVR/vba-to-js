var slice = Array.prototype.slice;
function rest() {
	return slice.call(arguments, 1);
}
exports.show = function () {
	console.log(rest(1, 2, 3));
};
