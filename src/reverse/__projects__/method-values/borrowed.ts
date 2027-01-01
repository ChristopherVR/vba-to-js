function debounceLike<T extends (...a: any[]) => any>(
	f: T,
): (...a: Parameters<T>) => ReturnType<T> {
	return function (this: unknown, ...args: Parameters<T>) {
		return f.apply(this, args);
	};
}
function plus(a: number, b = 2): number {
	return a + b;
}
export function borrowed(): void {
	const g = debounceLike(plus);
	console.log(g(1, 3), g(4));
	console.log(
		plus.call(null, 1, 5),
		plus.apply(null, [2, 3]),
		plus.bind(null, 10)(),
		plus.bind(null, 10)(7),
	);
	const xs = [3, 9, 4];
	console.log(Math.max.apply(null, xs), Math.min.apply(Math, xs));
	const plus5 = plus.bind(null, 5);
	console.log([1, 2].map((x) => plus5(x)).join());
}
