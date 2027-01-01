const reducer = (s = { n: 0, log: [] }, a) => {
	switch (a.type) {
		case 'add':
			return { ...s, n: s.n + a.by, log: [...s.log, a.type] };
		case 'reset':
			return { ...s, n: 0 };
		default:
			return s;
	}
};

exports.show = function () {
	console.log(
		[{ type: 'add', by: 2 }, { type: 'x' }, { type: 'add', by: 3 }].reduce(reducer, undefined),
		reducer(undefined, { type: 'reset' }),
	);
};
