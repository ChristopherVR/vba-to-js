// A linked list and a tree with collection methods of their own.
class LNode<T> {
	next: LNode<T> | null = null;
	constructor(public value: T) {}
}
class LinkedList<T> implements Iterable<T> {
	private head: LNode<T> | null = null;
	private tail: LNode<T> | null = null;
	length = 0;
	static from<U>(xs: Iterable<U>): LinkedList<U> {
		const l = new LinkedList<U>();
		for (const x of xs) l.push(x);
		return l;
	}
	push(...xs: T[]): this {
		for (const x of xs) {
			const n = new LNode(x);
			if (this.tail) this.tail.next = n;
			else this.head = n;
			this.tail = n;
			this.length++;
		}
		return this;
	}
	shift(): T | undefined {
		const n = this.head;
		if (!n) return undefined;
		this.head = n.next;
		if (!this.head) this.tail = null;
		this.length--;
		return n.value;
	}
	*[Symbol.iterator](): Iterator<T> {
		for (let n = this.head; n; n = n.next) yield n.value;
	}
	map<U>(f: (x: T, i: number) => U): LinkedList<U> {
		let i = 0;
		const out = new LinkedList<U>();
		for (const x of this) out.push(f(x, i++));
		return out;
	}
	filter(f: (x: T) => boolean): LinkedList<T> {
		const out = new LinkedList<T>();
		this.forEach((x) => {
			if (f(x)) out.push(x);
		});
		return out;
	}
	forEach(f: (x: T) => void): void {
		for (const x of this) f(x);
	}
	reduce<A>(f: (a: A, x: T) => A, start: A): A {
		let a = start;
		this.forEach((x) => {
			a = f(a, x);
		});
		return a;
	}
	find(f: (x: T) => boolean): T | undefined {
		for (const x of this) if (f(x)) return x;
		return undefined;
	}
	reverse(): LinkedList<T> {
		return this.reduce((l, x) => {
			const n = new LinkedList<T>().push(x);
			l.forEach((y) => n.push(y));
			return n;
		}, new LinkedList<T>());
	}
	join(s = ','): string {
		return [...this].join(s);
	}
	includes(x: T): boolean {
		return [...this].includes(x);
	}
	at(i: number): T | undefined {
		return [...this].at(i);
	}
}
class Tree {
	private kids: Tree[] = [];
	constructor(readonly name: string) {}
	add(...k: Tree[]) {
		this.kids.push(...k);
		return this;
	}
	some(f: (t: Tree) => boolean): boolean {
		return f(this) || this.kids.some((k) => k.some(f));
	}
	every(f: (t: Tree) => boolean): boolean {
		return f(this) && this.kids.every((k) => k.every(f));
	}
	map<U>(f: (t: Tree, depth: number) => U, d = 0): U[] {
		return [f(this, d), ...this.kids.flatMap((k) => k.map(f, d + 1))];
	}
	get size(): number {
		return this.kids.reduce((s, k) => s + k.size, 1);
	}
	sort() {
		this.kids.sort((a, b) => a.name.localeCompare(b.name));
		this.kids.forEach((k) => k.sort());
		return this;
	}
}
export function main(): void {
	const l = LinkedList.from([1, 2, 3]).push(4, 5);
	const k = 2;
	let seen = '';
	l.forEach((x) => {
		seen += x * k;
	});
	console.log(
		seen,
		l.length,
		l.map((x, i) => x * i + k).join(),
		l.filter((x) => x > k).join('|'),
		l.reduce((a, x) => a + x, k),
		l.find((x) => x > k + 1),
		l.reverse().join(''),
		l.shift(),
		l.includes(1),
		l.at(-1),
		l.length,
	);
	const names = l.map((x) => `n${x}`).filter((n) => n !== `n${k}`);
	console.log(
		[...names],
		names.reduce<Record<string, number>>((m, n) => ({ ...m, [n]: n.length }), {}),
	);
	const t = new Tree('root').add(new Tree('b').add(new Tree('z'), new Tree('c')), new Tree('a'));
	const want = 'c';
	console.log(
		t.size,
		t.some((x) => x.name === want),
		t.every((x) => x.name.length < k),
		t.map((x, d) => '-'.repeat(d) + x.name).join(' '),
		t.sort().map((x) => x.name),
	);
}
