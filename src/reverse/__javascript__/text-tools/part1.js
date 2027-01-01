const tokens = (src) => {
	const re = /\s*(?:(\d+\.?\d*)|([a-z]\w*)|(.))/giy;
	const out = [];
	let m;
	while ((m = re.exec(src)) && m[0])
		out.push(m[1] ? { t: 'num', v: +m[1] } : m[2] ? { t: 'id', v: m[2] } : { t: 'op', v: m[3] });
	return out;
};
exports.show = function () {
	console.log(
		tokens('a1 + 2.5*(b-3)')
			.map((t) => t.t + ':' + t.v)
			.join(' '),
	);
};
