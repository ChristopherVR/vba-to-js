// Functions called through a value: defaults, optional and rest parameters, `undefined` for one of
// them, and arrays that they change.

type Grow = (list: number[], v: number) => number;

function named(x: number, y = 5, s = 'n'): string {
	return `${x}:${y}:${s}`;
}

function total(first: number, ...rest: number[]): number {
	let t = first;
	for (const r of rest) t = t * 10 + r;
	return t;
}

function count(...all: unknown[]): number {
	return all.length;
}

function fill(list: number[], v: number): number {
	list.push(v, v);
	return list.length;
}

function apply(f: (a: number, b?: number) => string): string {
	return `${f(1)} ${f(1, 2)} ${f(1, undefined)}`;
}

function grown(f: Grow, list: number[]): string {
	return `${f(list, 7)}/${list.length}`;
}

export function main(): void {
	const plain = (x = 5, y = 6): string => `${x}-${y}`;
	console.log(plain(), plain(1), plain(1, 2), plain(undefined, 3), plain(4, undefined));
	const mixed = (a: string, b = 'b', c = true, d = a + b): string => `${a}${b}${c}${d}`;
	console.log(mixed('a'), mixed('a', 'z'), mixed('a', undefined, false), mixed('a', 'q', false, 'd'));
	const maybe = (x: number, note?: string): string => (note === undefined ? `${x}` : `${x}${note}`);
	console.log(maybe(1), maybe(2, '!'), maybe(3, undefined));
	const ages = new Map<string, number>([['ann', 3]]);
	let unset: number | undefined;
	console.log(plain(ages.get('ann'), ages.get('bob')), plain(unset), named(1, ages.get('bob')));
	unset = 9;
	console.log(plain(unset), named(2, unset), named(3, undefined, 'x'));
	const sum = (...ns: number[]): number => ns.reduce((a, b) => a + b, 0);
	const tail = (head: string, ...rest: string[]): string => `${head}(${rest.join()})${rest.length}`;
	console.log(sum(), sum(1), sum(1, 2, 3, 4, 5), tail('h'), tail('h', 'a', 'b'));
	const all = count;
	const join = total;
	console.log(all(), all(1, 'b', null, 4), join(1), join(1, 2, 3, 4), total(1, 2), count(1, 2, 3));
	console.log(apply(named), apply((a, b = 8) => `${a + b}`), apply((a) => `${a}`));
	const add = (l: number[]) => l.push(l.length);
	const wipe = (l: number[], v: number): void => {
		l[0] = v;
		l.sort((a, b) => b - a);
	};
	const xs = [1];
	console.log(add(xs), add(xs), xs.join());
	wipe(xs, 8);
	add(xs);
	console.log(xs.join(), grown((l, v) => l.push(v), xs), grown(fill, xs), xs.join());
	const filled = fill;
	console.log(filled(xs, 0), xs.length, add([1, 2]), xs.map((v, i) => v * i).join());
	let calls = 0;
	const lazy = (n = ++calls, m = n * 2): number => n + m;
	console.log(lazy(), lazy(5), lazy(), lazy(1, 1), calls);
	console.log([1, 2].map((v, i, whole = [9]) => v + i + whole.length).join(), [3, 4].map(count).join());
}
