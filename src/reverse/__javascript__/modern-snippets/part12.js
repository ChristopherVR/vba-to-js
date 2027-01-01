const inv = { a: 1, b: 2 };
const flip = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k]));

exports.show = function () {
	console.log(flip(inv), Object.entries(inv).sort(([, a], [, b]) => b - a)[0][0]);
	const { a, ...others } = inv;
	console.log(a, others, 'a' in others);
};
