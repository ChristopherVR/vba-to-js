const uniq = (xs) => new Set(xs);
exports.show = function () {
	const u = uniq([1, 1, 2]);
	console.log(u, u.size);
};
