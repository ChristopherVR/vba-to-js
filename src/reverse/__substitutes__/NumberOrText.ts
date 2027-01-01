// Texts and numbers that look alike are different values: in ===, switch, includes and indexOf.
type V = string | number;
const five = (v: V) => (v === 5 ? 'five' : v === '5' ? 'text5' : v !== 7 ? 'other' : 'seven');
const sw = (v: V) => {
	switch (v) {
		case 1:
			return 'one';
		case '1':
			return 'text1';
		case 'a':
			return 'A';
		default:
			return '?';
	}
};
const sb = (v: V | boolean) => {
	switch (v) {
		case true:
			return 'yes';
		case false:
			return 'no';
		case 0:
			return 'zero';
		case '':
			return 'empty';
		default:
			return String(v);
	}
};
const has = (xs: V[], v: V) => `${xs.includes(v)} ${xs.indexOf(v)}`;
const same = (a: V, b: V) => a === b;
export function main(): void {
	const vs: V[] = [5, '5', 'x', 7, '', 0, 1, '1', 'a'];
	console.log(vs.map(five).join());
	console.log(vs.map(sw).join());
	console.log(vs.map(sb).join('|'), sb(true), sb(false));
	console.log(has(vs, 5), has(vs, 'q'), has(['5'], 5), has([0], ''));
	console.log(same(5, '5'), same('x', 5), same('', 0), same('a', 'a'), same(2, 2));
}
