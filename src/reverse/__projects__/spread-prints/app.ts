// Lists spread out in what is printed.
export function main(): void {
	const xs: string[] = [];
	const ns = [1, 2.5];
	const f = (...a: unknown[]) => console.log('>', ...a, '<');
	console.log(...xs);
	console.log('a', ...xs, 'b');
	console.log(...ns);
	f();
	f(1, 'x', [1], { a: null }, undefined, true);
	console.log(...'abc');
	console.log(...new Set([1, 2]));
}
