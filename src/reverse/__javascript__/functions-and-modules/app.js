// Small everyday modules of functions: validation, a registry, a grid, markup, pipelines and a stack.
exports.main = function () {
	require('./validation').show();
	require('./registry').show();
	require('./grid').show();
	require('./markup').show();
	require('./pipelines').show();
	require('./stack').show();
	require('./details').show();
};
