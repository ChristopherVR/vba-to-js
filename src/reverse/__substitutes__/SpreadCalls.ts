// A call of a function value with the arguments in an array, and with fewer than it has parameters.

type Op = (...ns: number[]) => number;
function total(first: number, ...rest: number[]): number {
	return first * 100 + rest.length;
}
function run(f: Op, xs: number[]): number {
	return f(...xs);
}
class Bus {
	hs: ((a: string, n?: number) => void)[] = [];
	on(h: (a: string, n?: number) => void): void {
		this.hs.push(h);
	}
	emit(...args: [string, number?]): void {
		for (const h of this.hs) h(...args);
	}
}
export function main(): void {
	const xs = [1, 2, 3, 4, 5, 6];
	const sum = (...ns: number[]): number => ns.reduce((a, b) => a + b, 0);
	const two = (a: number, b = 7): string => `${a}/${b}`;
	const opt = (a: number, b?: number): string => `${a}:${b}`;
	console.log(
		sum(...xs),
		sum(1, ...xs, 2),
		run(sum, xs),
		run(total, xs),
		run((a, b) => a! - b!, xs),
	);
	const one = [9];
	console.log(
		two(...(one as [number])),
		two(4, ...one),
		opt(...(one as [number])),
		sum(...[]),
		sum(...[1, 2]),
	);
	const say = (...t: string[]): void => console.log(t.join('+'));
	say('a', ...['b', 'c'].map((s) => s + s));
	const wrap =
		(f: (...a: number[]) => number) =>
		(...a: number[]): number =>
			f(...a) + 1;
	console.log(wrap(sum)(1, 2, 3));
	let i = 1;
	console.log(sum(i++, ...xs.slice(i), i++), i);
	const b = new Bus();
	b.on((a, n) => console.log(a, n));
	b.on((a) => console.log(a));
	b.emit('x', 1);
	b.emit('y');
	const memo = new Map<string, number>();
	const mem =
		(f: Op): Op =>
		(...a) => {
			const k = a.join();
			if (!memo.has(k)) memo.set(k, f(...a));
			return memo.get(k)!;
		};
	fewer();
	console.log(mem(sum)(1, 2), mem(sum)(1, 2), memo.size);
}
export function fewer(): void {
	const few = (a: string, n?: number): void => console.log(a, n);
	const g: (a: string, n?: number) => void = (a, n) => console.log(a, n, n === undefined, typeof n);
	few('a');
	g('b');
	const hs: ((a: string, n?: number) => void)[] = [(a, n) => console.log(a, n ?? 'none')];
	for (const h of hs) h('c');
}
