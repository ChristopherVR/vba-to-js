// Methods mixed into a prototype, a constructor without new, a walk through a tree and CSV text.
exports.main = function () {
	require('./mixin').show();
	require('./stack').show();
	require('./walk').show();
	require('./csv').show();
};
