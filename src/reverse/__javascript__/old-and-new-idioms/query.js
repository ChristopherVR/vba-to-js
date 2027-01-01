const parseQuery = (q) =>
	q
		.replace(/^\?/, '')
		.split('&')
		.filter(Boolean)
		.reduce((o, p) => {
			const [k, v = ''] = p.split('=').map(decodeURIComponent);
			if (k.endsWith('[]')) (o[k.slice(0, -2)] ||= []).push(v);
			else o[k] = v;
			return o;
		}, {});
exports.show = function () {
	console.log(parseQuery('?a=1&b[]=x&b[]=y%20z&c'), parseQuery(''));
	const s = Object.entries({ a: 1, b: [2, 3] })
		.flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => `${k}[]=${x}`) : `${k}=${v}`))
		.join('&');
	console.log(s);
};
