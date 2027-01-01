const s = 'The quick brown fox';
exports.show = function () {
	console.log(
		s
			.split(' ')
			.map((w) => w[0].toUpperCase() + w.slice(1).toLowerCase())
			.join(' '),
		s.replace(/[aeiou]/g, (c) => c.toUpperCase()),
		[...s].reverse().join(''),
		s.padEnd(22, '.') + '|',
		s.lastIndexOf('o'),
		s.at(-1),
		s.codePointAt(0),
		'a-b_c'.split(/[-_]/),
		' x '.trimStart() + '|',
		'abc'.localeCompare('abd'),
		'x'.concat(1, null),
	);
};
