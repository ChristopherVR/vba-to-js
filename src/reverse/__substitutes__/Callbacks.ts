// Arrow functions passed to array methods: each call is a loop around the arrow's body.
export function main(): void {
	const xs = [5, 3, 8, 1];
	const doubled = xs.map((x) => x * 2);
	console.log(doubled.join(','));
	const big = xs.filter((x) => x > 2);
	console.log(big.join(','));
	const sum = xs.reduce((acc, x) => acc + x, 0);
	console.log('sum', sum);
	xs.forEach((x, i) => {
		console.log(i, x);
	});
	console.log(
		xs.some((x) => x > 7),
		xs.every((x) => x > 0),
	);
	console.log(
		xs.find((x) => x < 4),
		xs.findIndex((x) => x === 8),
	);
	const sorted = [...xs].sort((a, b) => a - b);
	console.log(sorted.join(' '));
	const words = ['pear', 'fig', 'apple'];
	words.sort();
	console.log(words.join(' '));
	const offset = 100;
	console.log(xs.map((x) => x + offset).join(','));
}
