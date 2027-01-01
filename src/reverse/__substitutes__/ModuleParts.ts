// Values taken apart at the top of a file, where VBA has no statement to do it.
export const { PI: pi, E: e } = Math;
const {
	a,
	b: [first, , third = 9],
	...rest
} = { a: 1, b: [2, 3], c: 4, d: 5 };
const [x, [y] = [7]] = [6] as [number, [number]?];
let { length } = 'abc';
export function main(): void {
	length++;
	console.log(pi.toFixed(2), e > 2, a, first, third, rest, x, y, length);
}
