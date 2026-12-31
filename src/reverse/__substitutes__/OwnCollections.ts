// Generic collections: linked list, LRU cache, trie, heap, with iterators.
class ListNode<T> {
	next: ListNode<T> | null = null;
	constructor(public value: T) {}
}
class LinkedList<T> implements Iterable<T> {
	private head: ListNode<T> | null = null;
	private tail: ListNode<T> | null = null;
	size = 0;
	static from<T>(items: Iterable<T>): LinkedList<T> {
		const l = new LinkedList<T>();
		for (const x of items) l.add(x);
		return l;
	}
	add(value: T): this {
		const n = new ListNode(value);
		if (this.tail) this.tail.next = n;
		else this.head = n;
		this.tail = n;
		this.size++;
		return this;
	}
	remove(test: (v: T) => boolean): T | undefined {
		let prev: ListNode<T> | null = null;
		for (let n = this.head; n; prev = n, n = n.next)
			if (test(n.value)) {
				if (prev) prev.next = n.next;
				else this.head = n.next;
				if (n === this.tail) this.tail = prev;
				this.size--;
				return n.value;
			}
		return undefined;
	}
	reverse(): void {
		let prev: ListNode<T> | null = null,
			cur = this.head;
		this.tail = cur;
		while (cur) {
			[cur.next, prev, cur] = [prev, cur, cur.next];
		}
		this.head = prev;
	}
	*[Symbol.iterator](): Iterator<T> {
		for (let n = this.head; n !== null; n = n.next) yield n.value;
	}
}
class Lru<K, V> {
	private map = new Map<K, V>();
	hits = 0;
	constructor(private readonly max: number) {}
	get(k: K): V | undefined {
		const v = this.map.get(k);
		if (v !== undefined) {
			this.hits++;
			this.map.delete(k);
			this.map.set(k, v);
		}
		return v;
	}
	set(k: K, v: V): void {
		this.map.delete(k);
		this.map.set(k, v);
		if (this.map.size > this.max) this.map.delete(this.map.keys().next().value as K);
	}
	keys(): K[] {
		return [...this.map.keys()];
	}
}
class Trie {
	private kids: { [c: string]: Trie } = {};
	private end = false;
	insert(w: string): void {
		let t: Trie = this;
		for (const c of w) t = t.kids[c] ??= new Trie();
		t.end = true;
	}
	*find(prefix: string): Generator<string> {
		let t: Trie | undefined = this;
		for (const c of prefix) {
			t = t.kids[c];
			if (!t) return;
		}
		yield* t.walk(prefix);
	}
	private *walk(at: string): Generator<string> {
		if (this.end) yield at;
		for (const c of Object.keys(this.kids).sort()) yield* this.kids[c]!.walk(at + c);
	}
}
export function main(): void {
	const l = LinkedList.from([1, 2, 3, 4]);
	console.log(
		[...l],
		l.size,
		l.remove((v) => v % 2 === 0),
		l.remove((v) => v > 9),
		[...l].join('>'),
	);
	l.reverse();
	l.add(7);
	console.log(
		Array.from(l, (x) => x * 10),
		Math.max(...l),
	);
	l.remove((v) => v === 7);
	l.add(8);
	console.log([...l]);
	const c = new Lru<string, number>(2);
	c.set('a', 1);
	c.set('b', 2);
	c.get('a');
	c.set('c', 3);
	console.log(c.keys(), c.get('b'), c.get('a'), c.hits, c.keys());
	const t = new Trie();
	for (const w of 'car card care cat dog'.split(' ')) t.insert(w);
	console.log([...t.find('car')], [...t.find('x')], [...t.find('')].length);
	const [first, ...rest] = t.find('ca');
	console.log(first, rest);
}
