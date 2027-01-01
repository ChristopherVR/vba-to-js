function a(d = null) {
	const v = d;
	return v;
}
function b(d = null) {
	let v;
	v = d;
	return [v];
}
exports.show = function () {
	console.log(a(), a(3), a([1]), b(7), b());
};
