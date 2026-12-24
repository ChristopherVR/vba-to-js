// Iterators and iterables: classes with [Symbol.iterator], and generators over them.
class Range implements Iterable<number> {
	constructor(private from: number, private to: number) {}
	[Symbol.iterator](): Iterator<number> {
		let at = this.from;
		const end = this.to;
		return {
			next: (): IteratorResult<number> =>
				at < end ? { value: at++, done: false } : { value: undefined, done: true },
			return: (): IteratorResult<number> => {
				console.log('left at', at);
				return { value: undefined, done: true };
			},
		};
	}
}
class Counter implements IterableIterator<number> {
	private n = 0;
	next(): IteratorResult<number> {
		this.n++;
		if (this.n > 3) return { value: undefined, done: true };
		return { value: this.n, done: false };
	}
	[Symbol.iterator](): IterableIterator<number> {
		return this;
	}
}
class Bag {
	#items: string[] = [];
	private hits = 0;
	add(s: string): this {
		this.#items.push(s);
		return this;
	}
	*[Symbol.iterator](): IterableIterator<string> {
		for (const i of this.#items) {
			this.hits++;
			yield i;
		}
	}
	*reversed(): IterableIterator<string> {
		for (let i = this.#items.length - 1; i >= 0; i--) yield this.#items[i]!;
	}
	get count(): number {
		return this.hits;
	}
}
const evens = {
	limit: 6,
	*[Symbol.iterator](): Generator<number> {
		for (let i = 0; i <= this.limit; i += 2) yield i;
	},
};
function countdown(from: number): IterableIterator<number> {
	let n = from;
	return {
		next() {
			return n > 0 ? { value: n--, done: false } : { value: 0, done: true };
		},
		[Symbol.iterator]() {
			return this;
		},
	};
}
function total(xs: Iterable<number>): number {
	let sum = 0;
	for (const x of xs) sum += x;
	return sum;
}
function makeIds(prefix: string): Generator<string> {
	let made = 0;
	function* ids(): Generator<string> {
		while (made < 100) {
			made++;
			yield prefix + made;
		}
	}
	const first = ids();
	first.next();
	return ids();
}
export function main(): void {
	for (const x of new Range(1, 4)) console.log(x);
	for (const x of new Range(1, 9)) if (x === 3) break;
	console.log([...new Counter()].join(' '), Math.max(...new Range(2, 6)));
	const bag = new Bag().add('p').add('q');
	for (const s of bag) console.log(s, bag.count);
	console.log([...bag.reversed()].join(''), Array.from(bag).length, new Set(bag).size);
	console.log(total(evens), total([1, 2]), total(new Range(1, 4)), total(countdown(4)), total(new Set([5, 6])));
	const ids = makeIds('id');
	console.log(ids.next().value, ids.next().value);
	const [a, , c] = countdown(5);
	console.log(a, c);
	const it = [10, 20][Symbol.iterator]();
	console.log(it.next().value, it.next().value, it.next().done);
	const names = new Map([['k', 1]]).keys();
	console.log(names.next().value);
	const i2 = bag[Symbol.iterator]();
	i2.next();
	for (const rest of i2) console.log('rest', rest);
	console.log(Array.from(countdown(3), (x) => x * 2).join(','));
}
