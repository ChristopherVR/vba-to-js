const { readRules, apply } = require('./rules');
const text = `# price rules
bulk: qty >= 10 -> 15%
vip: tier = gold -> 5
# end
late: days > 30 -> -2.5%`;
exports.main = () => {
	const rules = readRules(text);
	console.log(
		rules.map((r) => `${r.name}/${r.field}/${r.op}/${r.value}/${r.change.kind}:${r.change.amount}`),
	);
	const orders = [
		{ qty: 12, tier: 'gold', days: 3, price: 200 },
		{ qty: 1, tier: 'none', days: 45, price: 80 },
		{ qty: 1, tier: 'none', days: 1, price: 9.99 },
	];
	for (const o of orders) {
		const { price, used } = apply(rules, o);
		console.log(price.toFixed(2), used.length ? used.join('+') : '-');
	}
	const totals = orders.reduce((acc, o) => {
		(acc[o.tier] ||= { n: 0, sum: 0 }).n++;
		acc[o.tier].sum += o.price;
		return acc;
	}, {});
	console.log(totals, Object.entries(totals).sort(([, a], [, b]) => b.sum - a.sum)[0][0]);
};
