// Classes with type parameters: what `Store<State>` gives, takes and calls back with.
class St<S> {
	private s: S;
	constructor(s: S) {
		this.s = s;
	}
	on(l: (s: S) => void): void {
		l(this.s);
	}
	pick<T>(f: (s: S) => T): T {
		return f(this.s);
	}
	get now(): S {
		return this.s;
	}
	peek(): S {
		return this.s;
	}
}
function part1(): void {
	const st = new St<Map<string, number>>(new Map([['a', 1]]));
	st.on((s) => {
		console.log(s.size);
	});
	console.log(
		st.pick((s) => s.get('a')),
		st.pick((s) => [...s.keys()].length),
		st.now.size,
		st.peek().has('a'),
	);
	for (const [k, v] of st.now) console.log(k, v);
}
interface User {
	name: string;
	tags: Set<string>;
}
type Listener<S> = (state: S, prev: S) => void;
class Store<S, A> {
	private readonly ls = new Set<Listener<S>>();
	constructor(
		private state: S,
		private readonly reduce: (s: S, a: A) => S,
	) {}
	subscribe(l: Listener<S>): () => void {
		this.ls.add(l);
		return () => void this.ls.delete(l);
	}
	dispatch(a: A): void {
		const p = this.state;
		this.state = this.reduce(p, a);
		this.ls.forEach((l) => l(this.state, p));
	}
}
function part2(): void {
	const st = new Store<User, Set<string>>({ name: 'x', tags: new Set() }, (s, a) => ({
		...s,
		tags: new Set([...s.tags, ...a]),
	}));
	const off = st.subscribe((s, p) => {
		console.log(p.tags.size, '->', s.tags.size, s.name.length);
	});
	st.dispatch(new Set(['q', 'r']));
	st.dispatch(new Set(['r', 't']));
	off();
	st.dispatch(new Set(['z']));
}
interface Repo<T> {
	find(id: string): T | undefined;
	all(): T[];
	each(f: (x: T, i: number) => void): void;
}
class Mem<T> implements Repo<T> {
	private m = new Map<string, T>();
	put(id: string, x: T): this {
		this.m.set(id, x);
		return this;
	}
	find(id: string): T | undefined {
		return this.m.get(id);
	}
	all(): T[] {
		return [...this.m.values()];
	}
	each(f: (x: T, i: number) => void): void {
		this.all().forEach(f);
	}
}
function part3(): void {
	const r: Repo<Map<string, number>> = new Mem<Map<string, number>>()
		.put('a', new Map([['k', 1]]))
		.put('b', new Map());
	console.log(
		r.find('a')?.size,
		r.find('zz')?.size,
		r.all().map((m) => m.size),
	);
	r.each((m, i) => {
		console.log(i, m.has('k'));
	});
}
class Node2<T> {
	next: Node2<T> | null = null;
	constructor(public value: T) {}
}
class List<T> {
	head: Node2<T> | null = null;
	size = 0;
	add(v: T): this {
		const n = new Node2(v);
		if (!this.head) this.head = n;
		else {
			let c = this.head;
			while (c.next) c = c.next;
			c.next = n;
		}
		this.size++;
		return this;
	}
	map<U>(f: (v: T) => U): List<U> {
		const o = new List<U>();
		for (let c = this.head; c; c = c.next) o.add(f(c.value));
		return o;
	}
	toArray(): T[] {
		const o: T[] = [];
		for (let c = this.head; c; c = c.next) o.push(c.value);
		return o;
	}
}
function part4(): void {
	const l = new List<number[]>().add([1, 2]).add([3]);
	console.log(
		l.map((v) => v.length).toArray(),
		l.size,
		l.head!.value.length,
		l.toArray().map((x) => x.join('-')),
	);
	const s = new List<Set<number>>().add(new Set([1, 1, 2]));
	console.log(s.map((v) => v.size).toArray(), s.head?.value.has(2));
}
class Spot {
	constructor(
		readonly x: number,
		readonly y: number,
	) {}
	add(o: Spot): Spot {
		return new Spot(this.x + o.x, this.y + o.y);
	}
	toString(): string {
		return '(' + this.x + ',' + this.y + ')';
	}
}
class Box<T> {
	constructor(private v: T) {}
	get value(): T {
		return this.v;
	}
	set value(v: T) {
		this.v = v;
	}
	map<U>(f: (v: T) => U): Box<U> {
		return new Box(f(this.v));
	}
}
class Pair<A, B> {
	constructor(
		readonly a: A,
		readonly b: B,
	) {}
	swap(): Pair<B, A> {
		return new Pair(this.b, this.a);
	}
}
function part5(): void {
	const b = new Box<Spot>(new Spot(1, 2));
	console.log(String(b.value.add(b.value)), b.map((p) => p.x + 1).value, b.value === b.value);
	b.value = new Spot(5, 5);
	console.log(b.value.x);
	const n = new Box<number>(4);
	n.value += 2;
	console.log(n.value, n.map((x) => 'v' + x).value);
	const p = new Pair<string, Set<number>>('k', new Set([1]));
	console.log(p.a.length, p.b.size, p.swap().a.size, p.swap().b);
}
export function main(): void {
	part1();
	part2();
	part3();
	part4();
	part5();
}
