// Arrays that a generator and what calls it both change.
function* drain(queue: number[]): Generator<number> {
	while (queue.length > 0) {
		const n = queue.shift()!;
		yield n;
	}
}
function* rows(xs: number[]): Generator<string> {
	console.log('rows');
	for (const x of xs) yield 'r' + x;
}
class Store {
	items: number[] = [1, 2];
	private log: string[] = [];
	*each(): Generator<number> {
		for (let i = 0; i < this.items.length; i++) {
			this.items[i] = this.items[i]! * 2;
			this.log.push('e' + i);
			yield this.items[i]!;
		}
	}
	*live(): Generator<number> {
		for (const x of this.items) {
			console.log('at', x);
			yield x;
		}
	}
	text(): string {
		return this.log.join() + ' ' + this.items.join();
	}
}
function collect(): string {
	const out: number[] = [];
	let last = 0;
	function* go(n: number): Generator<number> {
		while (n > 0) {
			out.push(n);
			last = n;
			yield n--;
		}
	}
	for (const x of go(3)) out.push(x * 100);
	return out.join() + ' ' + last;
}
export function main(): void {
	const q = [1, 2];
	for (const x of drain(q)) {
		console.log(x);
		if (x < 3) q.push(x + 2);
	}
	console.log(q.length);
	const xs = [1];
	for (const r of rows(xs)) {
		console.log(r);
		if (xs.length < 3) xs.push(xs.length + 1);
	}
	const s = new Store();
	for (const e of s.each()) console.log(e);
	console.log(s.text());
	for (const e of s.live()) if (s.items.length < 4) s.items.push(e * 10);
	console.log(s.text());
	console.log(collect());
	for (const x of drain([5, 6])) console.log(x);
}
