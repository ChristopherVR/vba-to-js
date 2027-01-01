// `for await` over an async iterator written by hand, whose `next()` waits for what is sent later.
class Channel<T> implements AsyncIterable<T> {
	private items: T[] = [];
	private takers: ((r: IteratorResult<T>) => void)[] = [];
	private closed = false;
	send(v: T): boolean {
		if (this.closed) return false;
		const t = this.takers.shift();
		if (t) t({ value: v, done: false });
		else this.items.push(v);
		return true;
	}
	close(): void {
		this.closed = true;
		for (const t of this.takers.splice(0)) t({ value: undefined as never, done: true });
	}
	next(): Promise<IteratorResult<T>> {
		if (this.items.length) return Promise.resolve({ value: this.items.shift()!, done: false });
		if (this.closed) return Promise.resolve({ value: undefined as never, done: true });
		return new Promise((r) => this.takers.push(r));
	}
	[Symbol.asyncIterator](): AsyncIterator<T> {
		return { next: () => this.next() };
	}
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function main(): Promise<void> {
	const ch = new Channel<number>();
	const seen: string[] = [];
	const reader = async (id: string): Promise<string> => {
		for await (const v of ch) {
			if (v === 2) continue;
			seen.push(id + v);
		}
		return id;
	};
	const all = Promise.all([reader('a'), reader('b')]);
	for (let i = 1; i <= 5; i++) {
		ch.send(i);
		if (i % 2 === 0) await wait(3);
	}
	ch.close();
	console.log(await all, seen.length, seen.slice(0, 2), ch.send(9));
	const late = new Channel<string>();
	late.send('x');
	late.send('stop');
	late.send('y');
	for await (const text of late) {
		if (text === 'stop') break;
		console.log(text);
	}
	late.close();
	console.log(await late.next());
}
