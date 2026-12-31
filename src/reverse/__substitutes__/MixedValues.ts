// Texts, numbers and booleans in one variable: 5 is not "5", and no test runs what it guards.
type V = string | number | boolean | null | undefined;
const eq = (v: V) =>
	[v === 'abc', v === 5, v === '5', v === true, v === 'True', v === -1, v !== 'abc', v !== 5]
		.map((b) => (b ? 1 : 0))
		.join('');
const two = (v: string | number) =>
	[v === 'abc', v === 5, v === '5', v !== 'abc'].map((b) => (b ? 1 : 0)).join('');
const sw = (v: string | number | boolean): string => {
	switch (v) {
		case 'abc':
			return 'text';
		case 5:
			return 'five';
		case '5':
			return 'five text';
		case true:
			return 'yes';
		default:
			return 'other';
	}
};
function best(xs: number[]): number | null {
	let b: number | null = null;
	for (const x of xs) if (b === null || x > b) b = x;
	return b;
}
function least(xs: number[]): number | undefined {
	let b: number | undefined;
	for (const x of xs) if (b === undefined || x < b) b = x;
	return b;
}
const ratio = (a: number, b: number): string => (b !== 0 && a / b > 2 ? 'big' : 'small');
const mod = (a: number, b: number) => b === 0 || a % b === 0;
const inRange = (x: number | null, lo: number | null, hi: number | null): boolean =>
	x !== null && (lo === null || x >= lo) && (hi === null || x <= hi);
const isBig = (v: unknown): boolean => typeof v === 'number' && v > 10;
const after = (v: string | number) => typeof v === 'string' && v > 'm';
const plus = (v: number | null) => v !== null && v + 1 === 6;
export function main(): void {
	for (const v of ['abc', 5, '5', true, 'True', -1, false, 0, '', null, undefined] as V[])
		console.log(String(v), eq(v));
	for (const v of ['abc', 5, '5', 0, '']) console.log(v, two(v), sw(v));
	console.log(sw(true), sw(false));
	console.log(best([3, 9, 4]), best([]), least([3, 1]), least([]));
	console.log(ratio(9, 0), ratio(9, 3), ratio(4, 3), mod(4, 0), mod(4, 2), mod(5, 2));
	console.log(
		inRange(null, 1, 2),
		inRange(5, null, null),
		inRange(5, 6, null),
		inRange(5, 1, 9),
		inRange(5, null, 4),
	);
	console.log(
		isBig('abc'),
		isBig(11),
		isBig(null),
		isBig({}),
		after(5),
		after('z'),
		after('a'),
		plus(null),
		plus(5),
	);
}
