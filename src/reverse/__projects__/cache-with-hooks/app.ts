// A bounded cache with hooks, iteration and a subclass.
type Hook<K, V> = (k: K, v: V, why: 'full' | 'old' | 'set') => void;
class Lru<K, V> implements Iterable<[K, V]> {
	protected readonly m = new Map<K, { v: V; at: number }>();
	private hooks: Hook<K, V>[] = [];
	protected tick = 0;
	constructor(readonly max: number) {}
	on(h: Hook<K, V>): () => void {
		this.hooks.push(h);
		return () => void (this.hooks = this.hooks.filter((x) => x !== h));
	}
	protected gone(k: K, why: Parameters<Hook<K, V>>[2]) {
		const e = this.m.get(k);
		if (!e) return;
		this.m.delete(k);
		for (const h of this.hooks) h(k, e.v, why);
	}
	get(k: K): V | undefined {
		const e = this.m.get(k);
		if (!e) return undefined;
		this.m.delete(k);
		this.m.set(k, { ...e, at: ++this.tick });
		return e.v;
	}
	set(k: K, v: V) {
		if (this.m.has(k)) this.gone(k, 'set');
		else if (this.m.size >= this.max) {
			const [first] = this.m.keys();
			this.gone(first!, 'full');
		}
		this.m.set(k, { v, at: ++this.tick });
		return this;
	}
	*[Symbol.iterator](): Iterator<[K, V]> {
		for (const [k, { v }] of this.m) yield [k, v];
	}
	get size() {
		return this.m.size;
	}
}
class Aging<K, V> extends Lru<K, V> {
	constructor(
		max: number,
		private readonly life: number,
	) {
		super(max);
	}
	override get(k: K) {
		const e = this.m.get(k);
		if (e && this.tick - e.at > this.life) {
			this.gone(k, 'old');
			return undefined;
		}
		return super.get(k);
	}
}
export function main(): void {
	const log: string[] = [];
	const c = new Lru<string, number>(2);
	const off = c.on((k, v, w) => log.push(k + v + w));
	c.set('a', 1).set('b', 2);
	c.get('a');
	c.set('c', 3).set('a', 9);
	off();
	c.set('d', 4);
	console.log([...c], log, c.size, c.get('zz'));
	const g = new Aging<number, { n: number }>(3, 2);
	g.on((k, v, w) => log.push(k + ':' + v.n + w));
	const o = { n: 5 };
	g.set(1, o).set(2, { n: 6 });
	console.log(g.get(1) === o, g.get(2), g.get(1)?.n);
	g.set(3, { n: 7 });
	g.get(3);
	console.log(
		g.get(2),
		g.size,
		log.slice(-1),
		new Map(g).size,
		Object.fromEntries([...g].map(([k, v]) => [k, v.n])),
	);
}
