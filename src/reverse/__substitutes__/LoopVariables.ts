// `for ... of` and `for ... in` with a variable declared before the loop, which keeps the last item.

export function main(): void {
	other();
	let x = 0;
	for (x of [1, 2]) console.log(x);
	console.log(x);
	const o = { n: 0 };
	for (o.n of [3, 4]) console.log(o.n);
	console.log(o.n);
	let k = '';
	for (k in { a: 1, b: 2 }) console.log(k);
	console.log(k);
	for (x of [5, 6]) {
		if (x === 5) break;
	}
	console.log(x);
	let r: number[] = [];
	for (r of [[1], [2, 3]]) console.log(r.length);
	console.log(r.length);
}
let g = 0;
function mod(): void {
	for (g of [7, 8]) if (g > 7) break;
	for (g of [7, 9]) g += 1;
}
export function other(): void {
	mod();
	console.log(g);
}
