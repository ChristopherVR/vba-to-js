// Generic containers whose methods have the names of array methods.
class Heap<T> {
	private a: T[] = [];
	constructor(private readonly less: (x: T, y: T) => boolean) {}
	get size() {
		return this.a.length;
	}
	push(v: T): void {
		this.a.push(v);
		let i = this.a.length - 1;
		while (i > 0) {
			const p = (i - 1) >> 1;
			if (!this.less(this.a[i]!, this.a[p]!)) break;
			[this.a[i], this.a[p]] = [this.a[p]!, this.a[i]!];
			i = p;
		}
	}
	pop(): T | undefined {
		const top = this.a[0];
		const last = this.a.pop();
		if (this.a.length && last !== undefined) {
			this.a[0] = last;
			let i = 0;
			for (;;) {
				let m = i;
				for (const c of [2 * i + 1, 2 * i + 2])
					if (c < this.a.length && this.less(this.a[c]!, this.a[m]!)) m = c;
				if (m === i) break;
				[this.a[i], this.a[m]] = [this.a[m]!, this.a[i]!];
				i = m;
			}
		}
		return top;
	}
}
class LNode<T> {
	next: LNode<T> | null = null;
	constructor(public value: T) {}
}
class List<T> implements Iterable<T> {
	private head: LNode<T> | null = null;
	private tail: LNode<T> | null = null;
	length = 0;
	add(v: T): this {
		const n = new LNode(v);
		if (this.tail) this.tail.next = n;
		else this.head = n;
		this.tail = n;
		this.length++;
		return this;
	}
	reverse(): this {
		let prev: LNode<T> | null = null,
			cur = this.head;
		this.tail = this.head;
		while (cur) {
			const next = cur.next;
			cur.next = prev;
			prev = cur;
			cur = next;
		}
		this.head = prev;
		return this;
	}
	remove(v: T): boolean {
		let prev: LNode<T> | null = null;
		for (let n = this.head; n; prev = n, n = n.next)
			if (n.value === v) {
				if (prev) prev.next = n.next;
				else this.head = n.next;
				if (n === this.tail) this.tail = prev;
				this.length--;
				return true;
			}
		return false;
	}
	*[Symbol.iterator]() {
		for (let n = this.head; n; n = n.next) yield n.value;
	}
}
class Lru<K, V> {
	private m = new Map<K, V>();
	constructor(private max: number) {}
	get(k: K): V | undefined {
		if (!this.m.has(k)) return undefined;
		const v = this.m.get(k)!;
		this.m.delete(k);
		this.m.set(k, v);
		return v;
	}
	set(k: K, v: V): void {
		this.m.delete(k);
		this.m.set(k, v);
		if (this.m.size > this.max) this.m.delete(this.m.keys().next().value as K);
	}
	keys(): K[] {
		return [...this.m.keys()];
	}
}
interface Trie {
	end?: boolean;
	kids: { [c: string]: Trie };
}
const insert = (t: Trie, w: string): void => {
	let n = t;
	for (const c of w) n = n.kids[c] ??= { kids: {} };
	n.end = true;
};
function* words(t: Trie, at = ''): Generator<string> {
	if (t.end) yield at;
	for (const c of Object.keys(t.kids).sort()) yield* words(t.kids[c]!, at + c);
}
class Sets {
	private readonly p: number[];
	constructor(n: number) {
		this.p = [...Array(n).keys()];
	}
	find(x: number): number {
		return this.p[x] === x ? x : (this.p[x] = this.find(this.p[x]!));
	}
	join(a: number, b: number): boolean {
		const [x, y] = [this.find(a), this.find(b)];
		if (x === y) return false;
		this.p[x] = y;
		return true;
	}
	get count(): number {
		return new Set(this.p.map((_, i) => this.find(i))).size;
	}
}
export function main(): void {
	const h = new Heap<{ p: number; n: string }>((a, b) => a.p < b.p);
	[5, 3, 8, 1, 9, 2].forEach((p) => h.push({ p, n: `t${p}` }));
	const out: string[] = [];
	while (h.size) out.push(h.pop()!.n);
	console.log(out.join(), h.pop());
	const l = new List<number>().add(1).add(2).add(3).add(4);
	console.log([...l.reverse()], l.remove(4), l.remove(1), l.remove(7), l.length, Math.max(...l));
	l.add(9);
	console.log([...l].join('-'));
	const c = new Lru<string, number>(2);
	c.set('a', 1);
	c.set('b', 2);
	c.get('a');
	c.set('c', 3);
	console.log(c.keys(), c.get('b'), c.get('a'));
	const t: Trie = { kids: {} };
	for (const w of ['tea', 'ten', 'to', 'in', 'inn']) insert(t, w);
	console.log([...words(t)], [...words(t.kids['t']!, 't')].length);
	const u = new Sets(6);
	console.log(u.join(0, 1), u.join(1, 2), u.join(0, 2), u.join(4, 5), u.count);
}
