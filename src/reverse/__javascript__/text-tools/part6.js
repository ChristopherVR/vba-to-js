const template = (t, d) =>
	t.replace(/\{\{(#?\/?)(\w+(?:\.\w+)*)\}\}/g, (_, k, p) =>
		k ? '' : (p.split('.').reduce((o, x) => (o == null ? undefined : o[x]), d) ?? ''),
	);
exports.show = function () {
	console.log(
		template('Hi {{user.name}}, {{n}} new{{#x}}{{/x}} {{no.pe}}!', { user: { name: 'Ann' }, n: 3 }),
	);
};
