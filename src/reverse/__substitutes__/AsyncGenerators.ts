// Asynchronous generators, recursion through yield*, and generators of classes that others extend.
async function load(n: number): Promise<number> {
	return n * 10;
}
async function* pages(count: number): AsyncGenerator<number> {
	for (let i = 1; i <= count; i++) {
		const page = await load(i);
		console.log('loaded', page);
		yield page;
	}
}
class Feed {
	private at = 0;
	async *[Symbol.asyncIterator](): AsyncGenerator<string> {
		while (true) {
			this.at++;
			yield 'item' + this.at;
		}
	}
}
async function* mapped<T, U>(source: AsyncIterable<T>, f: (x: T) => U): AsyncGenerator<U> {
	for await (const x of source) yield f(x);
}
interface Entry { name: string; kids: Entry[] }
function* visit(e: Entry, depth = 0): Generator<string> {
	yield '-'.repeat(depth) + e.name;
	for (const k of e.kids) yield* visit(k, depth + 1);
}
class Animal {
	protected words = ['a', 'b'];
	*speak(): Generator<string> {
		for (const w of this.words) {
			console.log('say');
			yield w;
		}
	}
}
class Dog extends Animal {
	override *speak(): Generator<string> {
		yield 'woof';
		yield* super.speak();
	}
}
function* args({ lo, hi }: { lo: number; hi: number }, ...more: number[]): Generator<number> {
	console.log('go');
	yield lo;
	yield hi;
	yield* more;
}
const squares = function* (n: number): Generator<number> {
	console.log('sq');
	for (let i = 1; i <= n; i++) yield i * i;
};
function* perms(xs: number[]): Generator<number[]> {
	if (xs.length <= 1) {
		yield xs;
		return;
	}
	for (let i = 0; i < xs.length; i++) {
		const rest = [...xs.slice(0, i), ...xs.slice(i + 1)];
		for (const p of perms(rest)) yield [xs[i]!, ...p];
	}
}
export async function main(): Promise<void> {
	for await (const p of pages(3)) {
		if (p === 20) break;
		console.log(p);
	}
	for await (const s of new Feed()) {
		console.log(s);
		if (s === 'item3') break;
	}
	for await (const m of mapped(pages(2), (x) => 'm' + x)) console.log(m);
	const g = pages(1);
	const first = await g.next();
	console.log(first.value, first.done, (await g.next()).done);
	const tree: Entry = { name: 'r', kids: [{ name: 'x', kids: [{ name: 'y', kids: [] }] }, { name: 'z', kids: [] }] };
	for (const line of visit(tree)) console.log(line);
	for (const w of new Dog().speak()) console.log(w);
	console.log([...args({ lo: 1, hi: 2 }, 3, 4)].join());
	for (const s of squares(3)) console.log(s);
	for (const p of perms([1, 2, 3])) console.log(p.join(''));
}
