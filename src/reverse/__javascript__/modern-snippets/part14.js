const slug = (s) =>
	s
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');

exports.show = function () {
	console.log(
		slug(' Hello, World! '),
		'a-b-c'.split('-', 2),
		'abc'.padStart(5, '*'),
		'x'.repeat(3),
		'abc'.at(-1),
	);
};
