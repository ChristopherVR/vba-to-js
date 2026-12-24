// An empty array given to a parameter that can be left out: Excel's IsMissing takes it for nothing.
class Bag {
	items: number[] = [1];
	constructor(items?: number[]) { if (items) this.items = items; }
}
function size(xs: number[] = [1, 2]): number { return xs.length; }
function kind(x?: any): string { return x === undefined ? 'none' : 'some'; }
const count = (...rest: number[][]): number => rest.length;
export function main(): void {
	const tally = count; console.log(tally([1], []), tally([], [2]));
	console.log(new Bag().items.length, new Bag([]).items.length, new Bag([5, 6]).items.length);
	console.log(size(), size([]), size([3]));
	console.log(kind(), kind([]), kind(0));
	Promise.resolve([] as number[]).then((xs) => console.log(Array.isArray(xs), xs.length));
}
