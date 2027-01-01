// Generic containers: a priority queue, an LRU cache, a trie, a graph and a result type.
class Heap<T> {
	private readonly xs: T[] = [];
	constructor(private readonly less: (a: T, b: T) => boolean) {}
	get size() {
		return this.xs.length;
	}
	push(x: T): void {
		const { xs } = this;
		xs.push(x);
		let i = xs.length - 1;
		while (i > 0) {
			const p = (i - 1) >> 1;
			if (!this.less(xs[i]!, xs[p]!)) break;
			[xs[i], xs[p]] = [xs[p]!, xs[i]!];
			i = p;
		}
	}
	pop(): T | undefined {
		const { xs } = this;
		const top = xs[0];
		const last = xs.pop();
		if (xs.length && last !== undefined) {
			xs[0] = last;
			for (let i = 0; ;) {
				const l = 2 * i + 1,
					r = l + 1;
				let m = i;
				if (l < xs.length && this.less(xs[l]!, xs[m]!)) m = l;
				if (r < xs.length && this.less(xs[r]!, xs[m]!)) m = r;
				if (m === i) break;
				[xs[i], xs[m]] = [xs[m]!, xs[i]!];
				i = m;
			}
		}
		return top;
	}
}
class Lru<K, V> {
	private readonly map = new Map<K, V>();
	hits = 0;
	constructor(
		private readonly max: number,
		private readonly load: (k: K) => V,
	) {}
	get(k: K): V {
		let v: V;
		if (this.map.has(k)) {
			this.hits++;
			v = this.map.get(k)!;
			this.map.delete(k);
		} else {
			v = this.load(k);
			if (this.map.size >= this.max) this.map.delete(this.map.keys().next().value as K);
		}
		this.map.set(k, v);
		return v;
	}
	keys(): K[] {
		return [...this.map.keys()];
	}
}
interface Node1 {
	next: Map<string, Node1>;
	end: boolean;
}
const node = (): Node1 => ({ next: new Map(), end: false });
class Trie {
	private readonly root = node();
	add(w: string): this {
		let n = this.root;
		for (const c of w) {
			let m = n.next.get(c);
			if (!m) n.next.set(c, (m = node()));
			n = m;
		}
		n.end = true;
		return this;
	}
	*find(prefix: string): Generator<string> {
		let n: Node1 | undefined = this.root;
		for (const c of prefix) {
			n = n.next.get(c);
			if (!n) return;
		}
		yield* this.walk(n, prefix);
	}
	private *walk(n: Node1, at: string): Generator<string> {
		if (n.end) yield at;
		for (const [c, m] of [...n.next].sort(([a], [b]) => (a < b ? -1 : 1)))
			yield* this.walk(m, at + c);
	}
}
type Result<T, E = string> = { ok: true; value: T } | { ok: false; error: E };
const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
const fail = <E>(error: E): Result<never, E> => ({ ok: false, error });
function shortest(
	edges: readonly (readonly [string, string, number])[],
	from: string,
	to: string,
): Result<{ cost: number; path: string[] }> {
	const out = new Map<string, [string, number][]>();
	for (const [a, b, w] of edges) {
		if (w < 0) return fail(`negative ${a}${b}`);
		for (const [x, y] of [
			[a, b],
			[b, a],
		] as const) {
			const l = out.get(x);
			l ? l.push([y, w]) : out.set(x, [[y, w]]);
		}
	}
	const best = new Map<string, number>([[from, 0]]),
		prev = new Map<string, string>();
	const q = new Heap<[string, number]>((a, b) => a[1] < b[1]);
	q.push([from, 0]);
	while (q.size) {
		const [at, cost] = q.pop()!;
		if (at === to) {
			const path = [at];
			for (let p = prev.get(at); p; p = prev.get(p)) path.unshift(p);
			return ok({ cost, path });
		}
		if (cost > (best.get(at) ?? Infinity)) continue;
		for (const [n, w] of out.get(at) ?? []) {
			const c = cost + w;
			if (c < (best.get(n) ?? Infinity)) {
				best.set(n, c);
				prev.set(n, at);
				q.push([n, c]);
			}
		}
	}
	return fail(`no way to ${to}`);
}
export function main(): void {
	const h = new Heap<number>((a, b) => a < b);
	[5, 3, 8, 1, 9, 2].forEach((n) => h.push(n));
	const out: number[] = [];
	while (h.size) out.push(h.pop()!);
	console.log(out, h.pop());
	let loads = 0;
	const c = new Lru<string, number>(2, (k) => {
		loads++;
		return k.length;
	});
	console.log(
		['a', 'bb', 'a', 'ccc', 'bb', 'a'].map((k) => c.get(k)),
		loads,
		c.hits,
		c.keys(),
	);
	const t = new Trie().add('car').add('card').add('cat').add('dog');
	console.log([...t.find('ca')], [...t.find('x')], t.find('do').next());
	const edges = [
		['a', 'b', 7],
		['a', 'c', 3],
		['c', 'b', 1],
		['b', 'd', 2],
	] as const;
	for (const to of ['d', 'z']) {
		const r = shortest(edges, 'a', to);
		console.log(r.ok ? `${r.value.path.join('>')} ${r.value.cost}` : r.error);
	}
	console.log(shortest([['a', 'b', -1]], 'a', 'b'));
}
