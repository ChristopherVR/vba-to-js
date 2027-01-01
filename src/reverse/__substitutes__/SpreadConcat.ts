// concat with spread lists of any length.
class Bag implements Iterable<number[]> {
	constructor(private readonly rows: number[][]) {}
	*[Symbol.iterator]() {
		for (const r of this.rows) yield [...r];
	}
}
function* gen() {
	yield 1;
	yield [2, 3];
}
export function main(): void {
	const b = new Bag([[1, 2], [3]]);
	const rows = [[5], [6, 7]];
	console.log(
		([] as number[]).concat(...b),
		([] as number[]).concat(...rows, 8),
		[0].concat(...rows),
		[1].concat([2], 3, ...rows),
		([] as unknown[]).concat(...gen()),
	);
}
