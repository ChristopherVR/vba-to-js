const matrix = Array.from({ length: 2 }, (_, i) => Array.from({ length: 3 }, (_, j) => i * 3 + j));

exports.show = function () {
	const t = matrix[0].map((_, j) => matrix.map((r) => r[j]));
	console.log(
		t,
		matrix.flat().filter((x) => x % 2),
		Math.max(...matrix.flat()),
	);
};
