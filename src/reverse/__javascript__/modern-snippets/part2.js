const sum = (...n) => n.reduce((a, b) => a + b, 0);
const avg = (...n) => (n.length ? sum(...n) / n.length : 0);

exports.show = function () {
	console.log(sum(1, 2, 3), avg(1, 2), avg());
};
