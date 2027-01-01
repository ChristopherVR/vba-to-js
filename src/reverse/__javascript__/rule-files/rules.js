const TESTS = new Map([
	['>=', (a, b) => a >= b],
	['>', (a, b) => a > b],
	['=', (a, b) => String(a) === String(b)],
]);
const readChange = (s) =>
	s.endsWith('%') ? { kind: 'percent', amount: parseFloat(s) } : { kind: 'flat', amount: +s };
function* lines(text) {
	for (const raw of text.split('\n')) {
		const line = raw.replace(/#.*$/, '').trim();
		if (line) yield line;
	}
}
exports.readRules = (text) =>
	[...lines(text)].map((line) => {
		const m =
			/^(?<name>\w+):\s*(?<field>\w+)\s*(?<op>>=|>|=)\s*(?<value>\S+)\s*->\s*(?<change>\S+)$/.exec(
				line,
			);
		if (!m) throw new Error('Bad rule: ' + line);
		const { name, field, op, value, change } = m.groups;
		return {
			name,
			field,
			op,
			value: isNaN(value) ? value : Number(value),
			change: readChange(change),
		};
	});
exports.apply = (rules, order) =>
	rules.reduce(
		({ price, used }, { name, field, op, value, change }) =>
			TESTS.get(op)(order[field], value)
				? {
						price:
							change.kind === 'percent' ? price * (1 - change.amount / 100) : price - change.amount,
						used: [...used, name],
					}
				: { price, used },
		{ price: order.price, used: [] },
	);
