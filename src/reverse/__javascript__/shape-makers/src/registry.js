const makers = new Map();

exports.register = (name, maker) => {
	makers.set(name, maker);
};
exports.make = function (name, ...args) {
	const maker = makers.get(name);
	return maker ? maker(...args) : null;
};
exports.names = () => [...makers.keys()];
