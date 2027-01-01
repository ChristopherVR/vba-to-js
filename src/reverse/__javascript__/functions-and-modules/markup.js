const esc = { '<': '&lt;', '>': '&gt;', '&': '&amp;' };
const h = (t, a, ...k) => {
	const at = Object.entries(a || {})
		.map(([k, v]) => (v === true ? ` ${k}` : ` ${k}="${v}"`))
		.join('');
	return `<${t}${at}>${k
		.flat()
		.map((c) => (c && c.raw) || String(c).replace(/[<>&]/g, (m) => esc[m]))
		.join('')}</${t}>`;
};
exports.show = function () {
	console.log(
		h(
			'ul',
			{ id: 'x', hidden: true },
			['a<b', 'c'].map((t) => ({ raw: h('li', null, t) })),
			5,
		),
	);
};
