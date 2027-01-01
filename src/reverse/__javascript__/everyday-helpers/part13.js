function validate(o, rules) {
	var errs = [];
	for (var k in rules) {
		var r = rules[k],
			v = o[k];
		if (r.required && (v === undefined || v === '')) errs.push(k + ' is required');
		else if (r.min !== undefined && v < r.min) errs.push(k + ' < ' + r.min);
		else if (r.test && !r.test.test(v)) errs.push(k + ' is invalid');
	}
	return errs;
}

exports.show = function () {
	console.log(
		validate(
			{ age: 3, mail: 'x' },
			{ name: { required: true }, age: { min: 18 }, mail: { test: /@/ } },
		),
	);
};
