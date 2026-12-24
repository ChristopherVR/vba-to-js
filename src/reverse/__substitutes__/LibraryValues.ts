// Functions of the JavaScript library used as values.
function apply(f: (n: number) => number, n: number): number {
	return f(n);
}

function twice(Number: (n: number) => number, xs: number[]): number[] {
	return xs.map(Number).map(Number);
}

export function main(): void {
	const largest = Math.max;
	console.log(largest(1, 5, 3), apply(Math.sqrt, 16), apply(Math.abs, -2));
	console.log(['1', '2.5'].map(Number).join(','), [1, 4, 9].map(Math.sqrt).join(','));
	console.log([0, 'a', '', null, 2].filter(Boolean).length, [1, true, 'x'].map(String).join('|'));
	const parse = parseInt;
	console.log(parse('12px'), [1.5, 2.5].map(Math.floor).join(), [[1], 2].map(Array.isArray).join());
	const table: Record<string, (n: number) => number> = { up: Math.ceil, down: Math.floor };
	console.log(table.up!(1.2), table.down!(1.8));
	console.log(twice((n) => n * 3, [1, 2]).join());
}
