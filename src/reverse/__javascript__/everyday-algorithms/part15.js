var months = 'Jan Feb Mar'.split(' ');
function fmt(d) {
	return [d.getDate(), months[d.getMonth()], d.getFullYear()].join('-');
}
function diff(a, b) {
	return Math.round((b - a) / 864e5);
}

exports.show = function () {
	console.log(fmt(new Date(2024, 1, 29)), diff(new Date(2024, 0, 1), new Date(2024, 2, 1)));
};
