var bound = function () {
	return this.k;
}.bind({ k: 5 });
function show() {
	return this.k;
}
exports.show = function () {
	console.log(bound(), show.call({ k: 6 }), show.apply({ k: 7 }, []));
};
