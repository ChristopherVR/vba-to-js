const fmt = (ms) => {
	const s = Math.floor(ms / 1000);
	return (
		[Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60]
			.map((n) => String(n).padStart(2, '0'))
			.join(':') +
		'.' +
		String(ms % 1000).padStart(3, '0')
	);
};
exports.show = function () {
	console.log(fmt(3723004), fmt(0), fmt(86399999));
};
