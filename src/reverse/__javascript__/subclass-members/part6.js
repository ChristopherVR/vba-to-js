var mixin = {
	shout: function () {
		return this.name.toUpperCase();
	},
};
function P(n) {
	this.name = n;
}
for (var k in mixin) P.prototype[k] = mixin[k];
exports.show = function () {
	console.log(new P('x').shout());
};
