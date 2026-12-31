// Endless sequences made of generators that are handed over as values.
class Seq<T> implements Iterable<T> {
	constructor(private readonly src: () => Iterator<T>) {}
	static range(a: number, b = Infinity, step = 1): Seq<number> {
		return new Seq(function* () {
			for (let i = a; i < b; i += step) yield i;
		});
	}
	static of<U>(...xs: U[]): Seq<U> {
		return new Seq(() => xs[Symbol.iterator]());
	}
	[Symbol.iterator]() {
		return this.src();
	}
	map<R>(f: (x: T, i: number) => R): Seq<R> {
		const self = this;
		return new Seq(function* () {
			let i = 0;
			for (const x of self) yield f(x, i++);
		});
	}
	filter(p: (x: T) => boolean): Seq<T> {
		const self = this;
		return new Seq(function* () {
			for (const x of self) if (p(x)) yield x;
		});
	}
	take(n: number): Seq<T> {
		const self = this;
		return new Seq(function* () {
			if (n <= 0) return;
			let k = 0;
			for (const x of self) {
				yield x;
				if (++k >= n) return;
			}
		});
	}
	chunk(n: number): Seq<T[]> {
		const self = this;
		return new Seq(function* () {
			let c: T[] = [];
			for (const x of self) {
				c.push(x);
				if (c.length === n) {
					yield c;
					c = [];
				}
			}
			if (c.length) yield c;
		});
	}
	toArray(): T[] {
		return [...this];
	}
	reduce<R>(f: (a: R, x: T) => R, init: R): R {
		let a = init;
		for (const x of this) a = f(a, x);
		return a;
	}
}
function* fib(): Generator<number, void, unknown> {
	let [a, b] = [0, 1];
	for (;;) {
		yield a;
		[a, b] = [b, a + b];
	}
}
function* tree(n: number, d = 0): Generator<string> {
	if (n < 1) return;
	yield '-'.repeat(d) + n;
	yield* tree(Math.floor(n / 2), d + 1);
	yield* tree(n - 2, d + 1);
}
export function main(): void {
	console.log(
		Seq.range(1)
			.filter((x) => x % 3 === 0)
			.map((x, i) => x * i)
			.take(4)
			.toArray(),
	);
	console.log(
		[...new Seq(fib).take(10)].join(),
		Seq.of('a', 'b', 'c', 'd', 'e').chunk(2).toArray(),
		Seq.range(0, 10, 4).reduce((a, x) => a + x, 0),
	);
	console.log([...tree(4)]);
	const it = fib();
	it.next();
	it.next();
	console.log(it.next(), it.next().value);
	const [x, y, ...rest] = Seq.range(5, 9);
	console.log(x, y, rest, Math.max(...Seq.of(3, 9, 4)), new Set(Seq.of(1, 1, 2)).size);
}
