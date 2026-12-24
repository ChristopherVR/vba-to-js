// An iterator written by hand, and generators that share a variable.
class Count implements Iterator<number> {
	private at = 0;
	constructor(private readonly end: number) {}
	next(): IteratorResult<number> {
		if (this.at < this.end) return { value: this.at++, done: false };
		return { value: undefined, done: true };
	}
	return(): IteratorResult<number> {
		console.log('closed');
		return { value: undefined, done: true };
	}
	[Symbol.iterator](): Iterator<number> {
		return this;
	}
}
function pair(): Generator<number>[] {
	let n = 0;
	function* up(): Generator<number> {
		while (true) yield ++n;
	}
	function* down(): Generator<number> {
		while (true) yield --n;
	}
	return [up(), down()];
}
async function* later(): AsyncGenerator<number> {
	for (const p of [Promise.resolve(1), Promise.resolve(2)]) yield await p;
}
export async function main(): Promise<void> {
	for (const x of new Count(5)) {
		if (x === 2) break;
		console.log(x);
	}
	console.log([...new Count(3)].join());
	console.log(Math.max(...new Count(4)));
	const [u, d] = pair();
	console.log(u!.next().value, u!.next().value, d!.next().value, u!.next().value);
	for await (const v of later()) console.log(v);
	for await (const v of [Promise.resolve(8), Promise.resolve(9)]) console.log(v);
	const m = new Map<number, string>();
	for (const x of new Count(2)) m.set(x, 'v' + x);
	console.log(m.size);
}
