const csv = (rows) =>
	rows
		.map((r) =>
			r
				.map((c) => (/[",\n]/.test(String(c)) ? '"' + String(c).replace(/"/g, '""') + '"' : c))
				.join(','),
		)
		.join('\n');
exports.show = function () {
	console.log(
		csv([
			['a', 1, null],
			['x,y', 'q"r', true],
			[undefined, 1.5, ''],
		]),
	);
};
