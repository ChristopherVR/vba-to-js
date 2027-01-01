var validators = {
	required: function (v) {
		return v != null && v !== '';
	},
	min: function (v, n) {
		return v.length >= n;
	},
};
function check(v, rules) {
	return Object.keys(rules).filter(function (r) {
		return !validators[r](v, rules[r]);
	});
}
exports.show = function () {
	console.log(check('ab', { required: true, min: 3 }), check('', { required: true }));
};
