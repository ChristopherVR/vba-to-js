class Opt {
	constructor(o) {
		const d = { a: 1, b: 'two', c: null };
		for (const k in d) this[k] = o[k] === undefined ? d[k] : o[k];
	}
}
exports.show = function () {
	console.log(new Opt({ a: 5 }), new Opt({ c: [1] }).c);
};
