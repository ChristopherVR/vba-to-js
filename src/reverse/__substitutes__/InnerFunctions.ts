// Functions that call themselves by a name of their own, lists that inner functions add to, deep copies.
type Json = null | number | string | Json[] | { [key: string]: Json };

function doubled(from: readonly number[], out: number[]): void {
	(function go(i: number): void {
		if (i >= from.length) return;
		out.push(from[i]! * 2);
		go(i + 1);
	})(0);
}

function counted(out: number[]): void {
	function add(n: number): void {
		out.push(n);
	}
	add(out.length);
	add(out.length);
}

function filled(out: string[], word: string): number {
	const add = (times: number): void => {
		if (!times) return;
		out.push(word);
		add(times - 1);
	};
	add(2);
	return out.length;
}

function depth(start: number): (n: number) => number {
	return function down(n: number): number {
		return n <= 0 ? start : down(n - 1) + 1;
	};
}

function copyOf(value: Json): Json {
	if (value === null || typeof value !== 'object') return value;
	if (Array.isArray(value)) return value.map(copyOf);
	const copy: { [key: string]: Json } = {};
	for (const key of Object.keys(value)) copy[key] = copyOf(value[key]!);
	return copy;
}

function cloned<T>(value: T): T {
	if (!value || typeof value !== 'object') return value;
	if (Array.isArray(value)) {
		const list: unknown[] = [];
		for (const item of value) list.push(cloned(item));
		return list as unknown as T;
	}
	const copy: any = {};
	for (const key in value) copy[key] = cloned(value[key]);
	return copy;
}

export function main(): void {
	const factorial = function fact(n: number): number {
		return n < 2 ? 1 : n * fact(n - 1);
	};
	console.log(factorial(5), depth(3)(4));
	console.log(
		[3, 4].map(function sum(n: number): number {
			return n < 1 ? 0 : n + sum(n - 1);
		}),
	);
	const list: number[] = [];
	doubled([1, 2, 3], list);
	counted(list);
	console.log(list);
	const words = ['a'];
	console.log(filled(words, 'b'), filled(words, 'c'), words.join());
	const data = { rows: [1, 2], size: { width: 3 } };
	const first = copyOf(data) as typeof data;
	first.rows.push(9);
	first.size.width = 0;
	const second = cloned(data);
	second.rows.push(8);
	console.log(data, first, second);
	const shared = [1];
	const from: Record<string, number[]> = { p: shared, q: shared };
	const to: Record<string, number[]> = {};
	for (const key in from) to[key] = from[key]!;
	to.p!.push(2);
	console.log(to);
}
