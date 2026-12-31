// A sorted tree, a dependency graph, a state machine and a cache that drops the oldest.
type Cmp<T> = (a: T, b: T) => number;
class Tree<K, V> {
	private root: Nd<K, V> | null = null;
	size = 0;
	constructor(private readonly cmp: Cmp<K> = (a, b) => (a < b ? -1 : a > b ? 1 : 0)) {}
	set(k: K, v: V): this {
		const add = (n: Nd<K, V> | null): Nd<K, V> => {
			if (!n) {
				this.size++;
				return { k, v, l: null, r: null };
			}
			const c = this.cmp(k, n.k);
			if (c < 0) n.l = add(n.l);
			else if (c > 0) n.r = add(n.r);
			else n.v = v;
			return n;
		};
		this.root = add(this.root);
		return this;
	}
	get(k: K): V | undefined {
		let n = this.root;
		while (n) {
			const c = this.cmp(k, n.k);
			if (c === 0) return n.v;
			n = c < 0 ? n.l : n.r;
		}
		return undefined;
	}
	*entries(n: Nd<K, V> | null = this.root): Generator<[K, V]> {
		if (!n) return;
		yield* this.entries(n.l);
		yield [n.k, n.v];
		yield* this.entries(n.r);
	}
	get height(): number {
		const h = (n: Nd<K, V> | null): number => (n ? 1 + Math.max(h(n.l), h(n.r)) : 0);
		return h(this.root);
	}
}
interface Nd<K, V> {
	k: K;
	v: V;
	l: Nd<K, V> | null;
	r: Nd<K, V> | null;
}
class Graph<N extends string> {
	private readonly e = new Map<N, Set<N>>();
	add(from: N, ...to: N[]): this {
		const s = this.e.get(from) ?? new Set<N>();
		to.forEach((t) => {
			s.add(t);
			if (!this.e.has(t)) this.e.set(t, new Set());
		});
		this.e.set(from, s);
		return this;
	}
	sort(): N[] {
		const out: N[] = [],
			state = new Map<N, 1 | 2>();
		const go = (n: N, path: N[]): void => {
			if (state.get(n) === 2) return;
			if (state.get(n) === 1) throw new Error('cycle ' + [...path, n].join('>'));
			state.set(n, 1);
			for (const d of this.e.get(n) ?? []) go(d, [...path, n]);
			state.set(n, 2);
			out.push(n);
		};
		for (const n of this.e.keys()) go(n, []);
		return out;
	}
}
type S = 'idle' | 'run' | 'stop';
type Ev = 'go' | 'halt' | 'reset';
const FSM: { [K in S]: Partial<Record<Ev, S>> } = {
	idle: { go: 'run' },
	run: { halt: 'stop' },
	stop: { reset: 'idle', go: 'run' },
};
const step = (s: S, e: Ev): S => FSM[s][e] ?? s;
class Lru<K, V> {
	private readonly m = new Map<K, V>();
	constructor(
		private readonly max: number,
		private readonly onDrop?: (k: K, v: V) => void,
	) {}
	get(k: K): V | undefined {
		const v = this.m.get(k);
		if (v !== undefined) {
			this.m.delete(k);
			this.m.set(k, v);
		}
		return v;
	}
	put(k: K, v: V): void {
		this.m.delete(k);
		this.m.set(k, v);
		if (this.m.size > this.max) {
			const [old] = this.m.keys();
			const gone = this.m.get(old!)!;
			this.m.delete(old!);
			this.onDrop?.(old!, gone);
		}
	}
	get keys(): K[] {
		return [...this.m.keys()];
	}
}
class Walker {
	at = 0;
	lib = 'walk';
	step(n: number): this {
		this.at += n;
		return this;
	}
	get property(): string {
		return this.lib + this.at;
	}
}
export function main(): void {
	const t = new Tree<string, number>();
	for (const [i, w] of 'the cat sat on the mat'.split(' ').entries()) t.set(w, i);
	console.log(
		t.size,
		t.height,
		t.get('the'),
		t.get('dog'),
		[...t.entries()].map(([k, v]) => `${k}${v}`),
	);
	const d = new Tree<Date, string[]>((a, b) => b.getTime() - a.getTime())
		.set(new Date(1000), ['a'])
		.set(new Date(5000), ['b', 'c']);
	console.log(
		[...d.entries()].map(([k, v]) => k.getTime() + v.length),
		d.get(new Date(5000))?.length,
	);
	console.log(
		new Graph<string>().add('app', 'ui', 'db').add('ui', 'core').add('db', 'core').sort(),
	);
	try {
		new Graph<string>().add('a', 'b').add('b', 'a').sort();
	} catch (e) {
		console.log((e as Error).message);
	}
	console.log(
		(['go', 'halt', 'go', 'halt', 'reset', 'halt'] as Ev[])
			.reduce<S[]>((h, e) => [...h, step(h.at(-1)!, e)], ['idle'])
			.join(),
	);
	const gone: string[] = [];
	const l = new Lru<string, number[]>(2, (k, v) => {
		gone.push(k + v.length);
	});
	l.put('a', [1]);
	l.put('b', [1, 2]);
	l.get('a');
	l.put('c', []);
	console.log(l.keys, gone, l.get('b'), l.get('a')?.length);
	const w = new Walker().step(2);
	w.step(3);
	w.lib = 'run';
	console.log(w.property, w.lib);
}
