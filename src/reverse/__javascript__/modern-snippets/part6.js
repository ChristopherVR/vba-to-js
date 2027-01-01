const pipe =
	(...fs) =>
	(x) =>
		fs.reduce((v, f) => f(v), x);
const trim = (s) => s.trim(),
	up = (s) => s.toUpperCase();

exports.show = function () {
	console.log(
		pipe(
			trim,
			up,
			(s) => s.split(''),
			(a) => a.reverse().join(''),
		)(' abc '),
	);
};
