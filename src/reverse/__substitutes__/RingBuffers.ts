// A cache, a ring of missing items, a heap and functions of functions.
class Lru<K, V> {
	private map = new Map<K, V>();
	hits = 0;
	misses = 0;
	constructor(
		private cap: number,
		private onEvict?: (k: K, v: V) => void,
	) {}
	get(k: K): V | undefined {
		const v = this.map.get(k);
		if (v === undefined && !this.map.has(k)) {
			this.misses++;
			return undefined;
		}
		this.map.delete(k);
		this.map.set(k, v as V);
		this.hits++;
		return v;
	}
	set(k: K, v: V): void {
		this.map.delete(k);
		this.map.set(k, v);
		if (this.map.size > this.cap) {
			const [old] = this.map.keys();
			const ov = this.map.get(old!)!;
			this.map.delete(old!);
			this.onEvict?.(old!, ov);
		}
	}
	keys() {
		return Array.from(this.map.keys());
	}
}
class Ring<T> implements Iterable<T> {
	private buf: (T | undefined)[];
	private head = 0;
	private n = 0;
	constructor(size: number) {
		this.buf = new Array<T | undefined>(size).fill(undefined);
	}
	push(x: T) {
		this.buf[(this.head + this.n) % this.buf.length] = x;
		if (this.n < this.buf.length) this.n++;
		else this.head = (this.head + 1) % this.buf.length;
	}
	*[Symbol.iterator](): Iterator<T> {
		for (let i = 0; i < this.n; i++) yield this.buf[(this.head + i) % this.buf.length] as T;
	}
}
class Heap<T> {
	private a: T[] = [];
	constructor(private less: (x: T, y: T) => boolean) {}
	get size() {
		return this.a.length;
	}
	push(x: T) {
		const a = this.a;
		a.push(x);
		let i = a.length - 1;
		while (i > 0) {
			const p = (i - 1) >> 1;
			if (!this.less(a[i]!, a[p]!)) break;
			[a[i], a[p]] = [a[p]!, a[i]!];
			i = p;
		}
	}
	pop(): T | undefined {
		const a = this.a;
		if (!a.length) return undefined;
		const top = a[0]!;
		const last = a.pop()!;
		if (a.length) {
			a[0] = last;
			let i = 0;
			for (;;) {
				const l = 2 * i + 1,
					r = l + 1;
				let m = i;
				if (l < a.length && this.less(a[l]!, a[m]!)) m = l;
				if (r < a.length && this.less(a[r]!, a[m]!)) m = r;
				if (m === i) break;
				[a[i], a[m]] = [a[m]!, a[i]!];
				i = m;
			}
		}
		return top;
	}
}
const curry =
	(f: (a: number, b: number, c: number) => number) => (a: number) => (b: number) => (c: number) =>
		f(a, b, c);
const compose =
	<T>(...fs: ((x: T) => T)[]) =>
	(x: T) =>
		fs.reduceRight((v, f) => f(v), x);
export function main(): void {
	const gone: string[] = [];
	const l = new Lru<string, number>(2, (k, v) => gone.push(`${k}=${v}`));
	l.set('a', 1);
	l.set('b', 2);
	l.get('a');
	l.set('c', 3);
	console.log(l.get('b'), l.keys(), gone, l.hits, l.misses);
	const r = new Ring<number>(3);
	for (let i = 1; i <= 5; i++) r.push(i * i);
	console.log([...r], Math.max(...r));
	const h = new Heap<{ p: number; s: string }>((x, y) => x.p < y.p);
	for (const [p, s] of [
		[5, 'e'],
		[1, 'a'],
		[3, 'c'],
		[2, 'b'],
		[4, 'd'],
	] as [number, string][])
		h.push({ p, s });
	let out = '';
	while (h.size) out += h.pop()!.s;
	console.log(out, h.pop());
	console.log(
		curry((a, b, c) => a * b + c)(2)(3)(4),
		compose<number>(
			(x) => x + 1,
			(x) => x * 10,
		)(5),
	);
}
