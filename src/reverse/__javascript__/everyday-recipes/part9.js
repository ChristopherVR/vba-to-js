var State = { IDLE: 0, RUN: 1 };
var names = [];
names[State.IDLE] = 'idle';
names[State.RUN] = 'run';

exports.show = function () {
	console.log(names, names[State.RUN], names[7]);
};
