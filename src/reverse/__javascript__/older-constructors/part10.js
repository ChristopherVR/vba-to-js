var d = new Date(2020, 1, 29);
function fmt(d) {
	return (
		d.getFullYear() +
		'-' +
		('0' + (d.getMonth() + 1)).slice(-2) +
		'-' +
		('0' + d.getDate()).slice(-2)
	);
}
exports.show = function () {
	console.log(fmt(d));
	d.setDate(d.getDate() + 1);
	console.log(fmt(d), d.getDay());
};
