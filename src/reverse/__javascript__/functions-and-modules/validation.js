class AggregateProblem extends Error {
	constructor(errors) {
		super(`${errors.length} problems`);
		this.errors = errors;
	}
}
const validate = (rules, v) => {
	const errs = [];
	for (const [n, r] of Object.entries(rules)) {
		try {
			r(v[n]);
		} catch (e) {
			errs.push({ n, m: e.message });
		}
	}
	if (errs.length) throw new AggregateProblem(errs);
	return true;
};
const need = (x) => {
	if (x == null) throw new Error('missing');
};
const min = (n) => (x) => {
	need(x);
	if (x < n) throw new RangeError(`< ${n}`);
};
exports.show = function () {
	const rules = { name: need, age: min(18) };
	console.log(validate(rules, { name: 'a', age: 20 }));
	try {
		validate(rules, { age: 3 });
	} catch (e) {
		console.log(e.message, e.errors, e instanceof AggregateProblem);
	}
};
