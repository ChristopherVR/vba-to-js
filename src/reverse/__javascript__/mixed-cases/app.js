// Cases and comparisons of two kinds, and objects of constants that are stored into.
const kind = (v) => {
	switch (v) {
		case 1:
			return 'one';
		case '1':
			return 'text one';
		case true:
			return 'yes';
		case null:
			return 'null';
		case undefined:
			return 'undef';
		default:
			return 'other';
	}
};
const num = (v) => {
	switch (v) {
		case 0:
			return 'zero';
		case 1:
		case 2:
			return 'few';
		default:
			return 'many';
	}
};
const txt = (v) => {
	switch (v) {
		case '0':
			return 'zero';
		case '10':
			return 'ten';
	}
	return '?';
};
const state = { on: false, n: 1, label: 'x' };
const C = { a: 1, b: 2 };
let last;
const L = { max: 3, min: 1 };
function part0() {
	const v = '2';
	switch (v) {
		case 2:
			console.log('n');
			break;
		case '2':
			console.log('s');
	}
	const n = 5;
	console.log(n === '5', v === 2, v == 2, true === 1, '' + n === '5');
}
function part1() {
	console.log([1, '1', true, null, undefined, [1]].map(kind));
}
function part2() {
	console.log([0, '0', '', 1, '2', true, false, null, 7].map(num));
}
function part3() {
	console.log([0, '0', 10, '10', '010', false].map(txt));
}
function part4() {
	state.on = !state.on;
	if (state.on) state.n += 2;
	state.label += 'y';
	console.log(state.on, state.n, state.label);
}
function part5() {
	({ x: C.a, y: last } = { x: 9, y: 8 });
	[C.b] = [7];
	console.log(C.a, C.b, last);
}
function part6() {
	const { max, min } = L;
	console.log(max - min, L.max * 2);
}
exports.main = function () {
	part0();
	part1();
	part2();
	part3();
	part4();
	part5();
	part6();
};
