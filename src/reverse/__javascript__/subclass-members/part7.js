var mixin = {
	shout: function () {
		return this.name.toUpperCase();
	},
};
function P(n) {
	this.name = n;
}
Object.assign(P.prototype, mixin);
exports.show = function () {
	console.log(new P('x').shout());
};
