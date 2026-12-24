// A call without arguments whose value is read more than once runs once.
let made = 0;
function letters(): string { made++; return 'ab'; }
function list(): number[] { made++; return [1, 2, 3]; }
function first(): { a: number; b: number } { made++; return { a: 1, b: 2 }; }
export function main(): void {
	for (const c of letters()) console.log(c);
	const [x, y] = list();
	const { a, b } = first();
	console.log(list().map((n) => n * 2).join(), x, y, a, b);
	console.log(made);
}
