exports.show = function () {
	console.log(
		'x'.concat(1, null),
		'x'.concat(undefined, true),
		'x' + null,
		`${null}`,
		'a'.repeat(2).concat(['b', 1]),
		String(null),
		[null, 1].join('-'),
		'n'.padStart(3, null),
	);
};
