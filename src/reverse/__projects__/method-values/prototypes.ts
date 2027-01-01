export function prototypes(): void {
	const up = String.prototype.toUpperCase;
	console.log(
		up.call('ab'),
		Array.prototype.slice.call([1, 2, 3], 1).join(),
		Array.prototype.map.call('abc', (c: string) => c + c).join(),
		[].concat.apply([], [[1], [2, 3]] as any).length,
	);
	const has = Object.prototype.hasOwnProperty;
	console.log(has.call({ a: 1 }, 'a'), has.call({ a: 1 }, 'b'));
}
